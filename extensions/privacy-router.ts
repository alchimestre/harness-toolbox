// Privacy router: redacts credentials from tool output, taints a session once private data
// enters it, and from then on keeps every model request of that session on a local model.
// Rules: config/privacy.yml (untracked), else built-in defaults only; PRIVACY_ROUTER_CONFIG overrides.
// The `before_provider_request` block is a backstop only: omp runs that hook fail-open (a throw or
// timeout sends the original payload) and skips it for Anthropic transport-backed requests.

import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { lookup } from "@oh-my-pi/pi-coding-agent/config/registry";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type CallVerdict,
	classifyCall,
	egressVerdict,
	isLocalModel,
	isTainted,
	mergeConfig,
	type PrivacyConfig,
	projectLevel,
	redact,
	TaintRegistry,
	type TaintLevel,
	type TaintState,
	writesRedactedPlaceholder,
} from "../src/privacy-core.ts";

export const TAINT_ENTRY = "harness-toolbox.privacy-taint";
const STATUS_KEY = "privacy-router";
const BLOCKED_PAYLOAD = {};

type Model = { provider: string; id: string };
type Ctx = {
	cwd: string;
	hasUI: boolean;
	model?: Model;
	agent?: { id: string; kind: string; parentId?: string };
	models: { resolve(spec: string): Model | undefined; list(): Model[] };
	sessionManager: { getEntries(): Array<{ type: string; customType?: string; data?: unknown }> };
	ui: {
		notify(message: string, type?: "info" | "warning" | "error"): void;
		setStatus(key: string, text: string | undefined): void;
		confirm(title: string, message: string): Promise<boolean>;
	};
	abort(): void;
};

export function loadConfig(): PrivacyConfig {
	const configDir = join(dirname(fileURLToPath(import.meta.url)), "..", "config");
	const candidates = [Bun.env.PRIVACY_ROUTER_CONFIG, join(configDir, "privacy.yml")];
	const path = candidates.find(candidate => candidate && existsSync(candidate));
	return mergeConfig(path ? Bun.YAML.parse(readFileSync(path, "utf8")) as Partial<PrivacyConfig> : undefined);
}

// One registry per process: the factory is rebound to every subagent session.
const registry = new TaintRegistry();

export default function privacyRouter(pi: ExtensionAPI, config: PrivacyConfig = loadConfig(), taint = registry): void {
	const offline = lookup("models.offline");
	const pendingVerdicts = new Map<string, CallVerdict>();
	const egressApproved = new Set<string>();
	const agentId = (ctx: Ctx) => ctx.agent?.id ?? "main";

	const localModel = (ctx: Ctx): Model | undefined =>
		(config.localModel ? ctx.models.resolve(config.localModel) : undefined) ??
		ctx.models.list().find(model => isLocalModel(model, config));

	/** Moves a tainted session onto the local model and keeps auxiliary calls on its provider. */
	const enforce = async (ctx: Ctx): Promise<void> => {
		const state = taint.get(agentId(ctx));
		if (!isTainted(state.level)) return;
		if (offline && !offline.get(pi.pi.settings)) offline.override(pi.pi.settings, true);
		ctx.ui.setStatus(STATUS_KEY, `🔒 local: ${state.reasons.at(-1) ?? state.level}`);
		if (isLocalModel(ctx.model, config)) return;
		const target = localModel(ctx);
		if (target && (await pi.setModel(target as never))) return;
		ctx.ui.notify("privacy-router: session is private but no local model is available; requests are blocked.", "error");
	};

	const raise = async (ctx: Ctx, level: TaintLevel, reason: string): Promise<void> => {
		for (const id of taint.raise(agentId(ctx), level, reason)) {
			if (id !== agentId(ctx)) continue;
			const { level: newLevel, reasons } = taint.get(id);
			pi.appendEntry(TAINT_ENTRY, { level: newLevel, reasons });
			ctx.ui.notify(`privacy-router: session marked ${newLevel} (${reason}); routing to the local model.`, "warning");
		}
		await enforce(ctx);
	};

	pi.on("session_start", async (_event, ctx: Ctx) => {
		taint.register(agentId(ctx), ctx.agent?.parentId);
		const saved = ctx.sessionManager.getEntries().filter(entry => entry.type === "custom" && entry.customType === TAINT_ENTRY).at(-1);
		if (saved?.data) taint.restore(agentId(ctx), saved.data as TaintState);
		const project = projectLevel(ctx.cwd, config);
		if (isTainted(project.level)) await raise(ctx, project.level, project.reason ?? "project");
		await enforce(ctx);
	});

	pi.on("turn_start", (_event, ctx: Ctx) => enforce(ctx));

	pi.on("tool_call", async (event, ctx: Ctx) => {
		const call = { toolName: event.toolName, input: event.input as Record<string, unknown> };
		if (writesRedactedPlaceholder(call)) {
			return { block: true, reason: "privacy-router: this write contains a [REDACTED:…] placeholder and would overwrite the real secret. Ask the user to make this change." };
		}
		pendingVerdicts.set(event.toolCallId, classifyCall(call, ctx.cwd, config));
		return egressGate(call, ctx);
	});

	const egressGate = async (call: { toolName: string; input: Record<string, unknown> }, ctx: Ctx) => {
		const verdict = egressVerdict(call, taint.get(agentId(ctx)).level, config);
		if (verdict === "allow" || egressApproved.has(agentId(ctx))) return undefined;
		const reason = `privacy-router: this session holds private data; ${call.toolName} would send it outside.`;
		if (verdict === "block" || !ctx.hasUI) return { block: true, reason };
		const approved = await ctx.ui.confirm("Private session: allow outbound web access?", `${call.toolName} queries may carry private context. Allow for the rest of this session?`);
		if (approved) egressApproved.add(agentId(ctx));
		return approved ? undefined : { block: true, reason };
	};

	pi.on("tool_result", async (event, ctx: Ctx) => {
		const verdict = pendingVerdicts.get(event.toolCallId) ?? { secret: false, level: "none" as const };
		pendingVerdicts.delete(event.toolCallId);
		let redactions = 0;
		const content = event.content.map(block => {
			if (block.type !== "text") return block;
			const result = redact(block.text, verdict.secret, config);
			redactions += result.count;
			return { ...block, text: result.text };
		});
		if (isTainted(verdict.level)) await raise(ctx, verdict.level, verdict.reason ?? event.toolName);
		else await enforce(ctx);
		return redactions > 0 ? { content } : undefined;
	});

	pi.on("before_provider_request", (event, ctx: Ctx) => {
		const state = taint.get(agentId(ctx));
		if (!isTainted(state.level) || isLocalModel(ctx.model, config)) return undefined;
		ctx.ui.notify(`privacy-router: blocked a ${state.level} request to ${ctx.model?.provider}/${ctx.model?.id}.`, "error");
		ctx.abort();
		return BLOCKED_PAYLOAD;
	});

	pi.on("before_subagent_spawn", (_event, ctx: Ctx) => {
		const state = taint.get(agentId(ctx));
		if (!isTainted(state.level)) return undefined;
		const target = localModel(ctx);
		if (!target) return { block: true, reason: "privacy-router: private session and no local model for the subagent." };
		return { model: [`${target.provider}/${target.id}`], note: `privacy: ${state.reasons.at(-1) ?? state.level}` };
	});

	pi.on("session_clear", (_event, ctx: Ctx) => {
		taint.clear(agentId(ctx));
		egressApproved.delete(agentId(ctx));
		pi.appendEntry(TAINT_ENTRY, { level: "none", reasons: [] });
		ctx.ui.setStatus(STATUS_KEY, undefined);
		if (offline && !taint.anyTainted()) offline.clearOverride(pi.pi.settings);
	});

	pi.registerCommand("private", {
		description: "Mark this session private (personal|regulated) and route it to the local model",
		getArgumentCompletions: prefix => ["personal", "regulated"].filter(level => level.startsWith(prefix)).map(level => ({ value: level, label: level })),
		handler: async (args, ctx) => {
			const level: TaintLevel = args.trim() === "regulated" ? "regulated" : "personal";
			await raise(ctx as unknown as Ctx, level, "marked by user");
		},
	});

	pi.setLabel("Privacy router");
}
