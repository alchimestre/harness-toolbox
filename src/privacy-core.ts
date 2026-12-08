// Pure logic for the privacy router: source classification, secret redaction, session taint.
// Runs under Bun (Bun.Glob); no omp imports so tests drive it directly.

import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

export type Level = "none" | "personal" | "regulated";
export type TaintLevel = Exclude<Level, "none">;

const LEVEL_RANK: Record<Level, number> = { none: 0, personal: 1, regulated: 2 };

export interface SourceRules {
	paths: string[];
	projects: string[];
	tools: string[];
	commands: string[];
}

export interface PrivacyConfig {
	localModel?: string;
	localProviders: string[];
	secret: Pick<SourceRules, "paths" | "commands">;
	personal: SourceRules;
	regulated: SourceRules;
	egressHosts: string[];
	allowlist: string[];
}

const NO_RULES: SourceRules = { paths: [], projects: [], tools: [], commands: [] };

export const DEFAULT_CONFIG: PrivacyConfig = {
	localProviders: ["llama.cpp", "ollama", "lm-studio", "apple"],
	secret: {
		paths: [
			"**/.env",
			"**/.env.*",
			"~/.zshrc",
			"~/.zprofile",
			"~/.bashrc",
			"~/.bash_profile",
			"~/.profile",
			"~/.ssh/**",
			"~/.kube/**",
			"~/.talos/**",
			"~/.aws/**",
			"~/.netrc",
			"~/.npmrc",
			"~/.omp/agent/mcp.json",
			"**/*kubeconfig*",
			"**/talosconfig",
		],
		commands: [
			"\\bsecurity\\s+find-(generic|internet)-password\\b",
			"\\bop\\s+(read|item\\s+get)\\b",
			"\\bprintenv\\b",
			"(^|[;&|]\\s*)env\\s*($|[;&|])",
			"\\bkubectl\\s+config\\s+view\\b.*--raw",
		],
	},
	personal: NO_RULES,
	regulated: NO_RULES,
	egressHosts: [
		"api.anthropic.com",
		"api.openai.com",
		"chatgpt.com/backend-api",
		"api.deepseek.com",
		"openrouter.ai",
		"generativelanguage.googleapis.com",
		"api.mistral.ai",
		"api.groq.com",
		"api.x.ai",
		"api.typesafe",
	],
	allowlist: ["AKIAIOSFODNN7EXAMPLE", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"],
};

export function mergeConfig(partial: Partial<PrivacyConfig> | undefined): PrivacyConfig {
	const base = DEFAULT_CONFIG;
	if (!partial) return base;
	return {
		localModel: partial.localModel ?? base.localModel,
		localProviders: partial.localProviders ?? base.localProviders,
		secret: {
			paths: [...base.secret.paths, ...(partial.secret?.paths ?? [])],
			commands: [...base.secret.commands, ...(partial.secret?.commands ?? [])],
		},
		personal: { ...NO_RULES, ...partial.personal },
		regulated: { ...NO_RULES, ...partial.regulated },
		egressHosts: [...base.egressHosts, ...(partial.egressHosts ?? [])],
		allowlist: [...base.allowlist, ...(partial.allowlist ?? [])],
	};
}

export function maxLevel(a: Level, b: Level): Level {
	return LEVEL_RANK[a] >= LEVEL_RANK[b] ? a : b;
}

export function isTainted(level: Level): level is TaintLevel {
	return level !== "none";
}

// ---------------------------------------------------------------- classification

export interface ToolCall {
	toolName: string;
	input: Record<string, unknown>;
}

export interface CallVerdict {
	/** Result comes from a credential source: redact assignments aggressively. */
	secret: boolean;
	level: Level;
	reason?: string;
}

export function classifyCall(call: ToolCall, cwd: string, config: PrivacyConfig): CallVerdict {
	const paths = callPaths(call, cwd);
	const command = call.toolName === "bash" ? String(call.input.command ?? "") : "";
	const secret =
		paths.some(path => matchesAnyGlob(path, config.secret.paths)) ||
		matchesAnyRegex(command, config.secret.commands);
	for (const level of ["regulated", "personal"] as const) {
		const reason = sourceMatch(config[level], call, paths, command);
		if (reason) return { secret, level, reason };
	}
	return { secret, level: "none" };
}

export function projectLevel(cwd: string, config: PrivacyConfig): CallVerdict {
	for (const level of ["regulated", "personal"] as const) {
		if (matchesAnyGlob(cwd, config[level].projects)) return { secret: false, level, reason: `project ${cwd}` };
	}
	return { secret: false, level: "none" };
}

function sourceMatch(rules: SourceRules, call: ToolCall, paths: string[], command: string): string | undefined {
	const tool = rules.tools.find(pattern => new Bun.Glob(pattern).match(call.toolName));
	if (tool) return `tool ${call.toolName}`;
	const path = paths.find(candidate => matchesAnyGlob(candidate, rules.paths));
	if (path) return `path ${path}`;
	if (matchesAnyRegex(command, rules.commands)) return "command";
	return undefined;
}

const PATH_FIELDS = ["path", "paths", "file", "file_path", "cwd"];
const SELECTOR_SUFFIX = /:(raw|\d|-\d).*$/;
const SHELL_SEPARATORS = /[\s;|&<>()'"`=]+/;

/** Every filesystem path a call names, resolved against cwd. `bash` is a token scan: best effort. */
export function callPaths(call: ToolCall, cwd: string): string[] {
	const raw: string[] = [];
	for (const field of PATH_FIELDS) {
		const value = call.input[field];
		if (typeof value === "string") raw.push(...value.split(";"));
		if (Array.isArray(value)) raw.push(...value.filter((entry): entry is string => typeof entry === "string"));
	}
	if (call.toolName === "bash") {
		const tokens = String(call.input.command ?? "").split(SHELL_SEPARATORS);
		raw.push(...tokens.filter(token => token.includes("/") || token.startsWith(".") || token.startsWith("~")));
	}
	const base = typeof call.input.cwd === "string" ? expandHome(call.input.cwd) : cwd;
	return raw
		.map(entry => entry.trim().replace(/^!/, "").replace(SELECTOR_SUFFIX, ""))
		.filter(entry => entry.length > 0 && !/^[a-z]+:\/\//.test(entry))
		.map(entry => {
			const expanded = expandHome(entry);
			return isAbsolute(expanded) ? expanded : resolve(base, expanded);
		});
}

function expandHome(path: string): string {
	return path === "~" || path.startsWith("~/") ? homedir() + path.slice(1) : path;
}

export function matchesAnyGlob(path: string, patterns: string[]): boolean {
	return patterns.some(pattern => new Bun.Glob(expandHome(pattern)).match(path));
}

function matchesAnyRegex(text: string, patterns: string[]): boolean {
	return text.length > 0 && patterns.some(pattern => new RegExp(pattern, "i").test(text));
}

// ---------------------------------------------------------------- redaction

export const REDACTION_MARK = "[REDACTED:";

const SECRET_PATTERNS: Array<{ kind: string; pattern: RegExp }> = [
	{ kind: "private-key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
	{ kind: "api-key", pattern: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g },
	{ kind: "github-token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g },
	{ kind: "aws-key", pattern: /\bAKIA[0-9A-Z]{16}\b/g },
	{ kind: "jwt", pattern: /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g },
	{ kind: "slack-token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{20,}/g },
	{ kind: "kube-key", pattern: /(?<=client-(?:key|certificate)-data:\s*)\S{40,}/g },
	{ kind: "prefixed-key", pattern: /\b(?:apikey|api_key|key)_[A-Za-z0-9]{24,}/g },
];

// Value of NAME=value where NAME says it is a credential.
const NAMED_ASSIGNMENT = /\b([A-Za-z_][A-Za-z0-9_]*(?:API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|_PAT)[A-Za-z0-9_]*)(\s*[:=]\s*['"]?)([^\s'"]{8,})/gi;
// In a credential file every assignment value is treated as secret. Tool output may prefix line numbers ("12|", "*12:").
const ANY_ASSIGNMENT = /^(\s*(?:[*>]?\s*\d+\s*[|:]\s*)?(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*)(\s*[:=]\s*['"]?)([^\s'"#]{6,})/gm;

export interface Redaction {
	text: string;
	count: number;
}

export function redact(text: string, secretSource: boolean, config: PrivacyConfig): Redaction {
	let count = 0;
	const keep = (match: string): boolean => config.allowlist.includes(match);
	let out = text;
	for (const { kind, pattern } of SECRET_PATTERNS) {
		out = out.replace(pattern, match => {
			if (keep(match)) return match;
			count++;
			return `${REDACTION_MARK}${kind}]`;
		});
	}
	const assignments = secretSource ? [NAMED_ASSIGNMENT, ANY_ASSIGNMENT] : [NAMED_ASSIGNMENT];
	for (const assignment of assignments) {
		out = out.replace(assignment, (match, name: string, separator: string, value: string) => {
			if (keep(value) || value.startsWith(REDACTION_MARK) || value.startsWith("$")) return match;
			count++;
			return `${name}${separator}${REDACTION_MARK}value]`;
		});
	}
	return { text: out, count };
}

/** An edit or write carrying a redaction marker would write the placeholder over the real secret. */
export function writesRedactedPlaceholder(call: ToolCall): boolean {
	if (call.toolName !== "edit" && call.toolName !== "write") return false;
	return JSON.stringify(call.input).includes(REDACTION_MARK);
}

// ---------------------------------------------------------------- egress

export type Egress = "allow" | "confirm" | "block";

export function egressVerdict(call: ToolCall, level: Level, config: PrivacyConfig): Egress {
	if (!isTainted(level)) return "allow";
	const outbound = isOutbound(call, config);
	if (!outbound) return "allow";
	if (outbound === "model-api" || level === "regulated") return "block";
	return "confirm";
}

function isOutbound(call: ToolCall, config: PrivacyConfig): "model-api" | "web" | undefined {
	if (call.toolName === "bash") {
		const command = String(call.input.command ?? "");
		return config.egressHosts.some(host => command.includes(host)) ? "model-api" : undefined;
	}
	if (call.toolName === "web_search") return "web";
	const path = String(call.input.path ?? call.input.url ?? "");
	if (/^https?:\/\/[^\s]*\?/.test(path)) return "web";
	return undefined;
}

// ---------------------------------------------------------------- taint registry

export interface TaintState {
	level: Level;
	reasons: string[];
	parentId?: string;
}

/** Taint for every agent in this process. Parent and subagent sessions share one registry. */
export class TaintRegistry {
	readonly #states = new Map<string, TaintState>();

	get(agentId: string): TaintState {
		return this.#states.get(agentId) ?? { level: "none", reasons: [] };
	}

	/** Registers an agent; a subagent starts at its parent's level. */
	register(agentId: string, parentId: string | undefined): TaintState {
		const existing = this.#states.get(agentId);
		if (existing) return existing;
		const inherited = parentId ? this.get(parentId) : undefined;
		const state: TaintState = {
			level: inherited?.level ?? "none",
			reasons: inherited && isTainted(inherited.level) ? [`inherited from ${parentId}`] : [],
			parentId,
		};
		this.#states.set(agentId, state);
		return state;
	}

	/** Raises an agent and every ancestor. Returns the ids whose level rose. */
	raise(agentId: string, level: TaintLevel, reason: string): string[] {
		const raised: string[] = [];
		let id: string | undefined = agentId;
		const seen = new Set<string>();
		while (id && !seen.has(id)) {
			seen.add(id);
			const state: TaintState = this.#states.get(id) ?? this.register(id, undefined);
			if (LEVEL_RANK[level] > LEVEL_RANK[state.level]) {
				state.level = level;
				state.reasons.push(id === agentId ? reason : `subagent ${agentId}: ${reason}`);
				raised.push(id);
			}
			id = state.parentId;
		}
		return raised;
	}

	restore(agentId: string, state: Pick<TaintState, "level" | "reasons">): void {
		const current = this.register(agentId, undefined);
		current.level = state.level;
		current.reasons = [...state.reasons];
	}

	clear(agentId: string): void {
		const state = this.#states.get(agentId);
		if (!state) return;
		state.level = "none";
		state.reasons = [];
	}

	anyTainted(): boolean {
		for (const state of this.#states.values()) if (isTainted(state.level)) return true;
		return false;
	}
}

export function isLocalModel(model: { provider: string } | undefined, config: PrivacyConfig): boolean {
	return model !== undefined && config.localProviders.includes(model.provider);
}
