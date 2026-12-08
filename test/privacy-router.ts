// Privacy router: incidents from past sessions plus taint propagation. Run: bun test/privacy-router.ts

import { mock } from "bun:test";
import { homedir } from "node:os";
import {
	callPaths,
	classifyCall,
	egressVerdict,
	mergeConfig,
	redact,
	TaintRegistry,
	writesRedactedPlaceholder,
} from "../src/privacy-core.ts";

let offlineValue = false;
mock.module("@oh-my-pi/pi-coding-agent/config/registry", () => ({
	lookup: (id: string) =>
		id === "models.offline"
			? {
					get: () => offlineValue,
					override: (_scope: unknown, value: boolean) => (offlineValue = value),
					clearOverride: () => (offlineValue = false),
				}
			: undefined,
}));
// Dynamic: the omp registry module only exists inside omp, so it must be mocked before the extension loads.
const { default: privacyRouter, TAINT_ENTRY } = await import("../extensions/privacy-router.ts");

function check(condition: unknown, label: string): void {
	if (!condition) throw new Error(`FAIL ${label}`);
	console.log(`ok ${label}`);
}

const HOME = homedir();
const config = mergeConfig({
	localModel: "llama.cpp/gemma",
	personal: { projects: ["**/jobsearch"], paths: ["~/Documents/Invoices/**"], tools: ["mcp__protonmail*"], commands: [] },
	regulated: { projects: [], paths: ["**/medical/**"], tools: [], commands: [] },
});
const FAKE_SK = `sk-ant-api03-${"a1B2".repeat(10)}`;
const FAKE_GHP = `ghp_${"Z9y8".repeat(9)}`;
const FAKE_JWT = `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.${"s".repeat(20)}`;

// --- core: incidents ------------------------------------------------------
{
	const zshrc = `export PATH=/bin\n#export ANTHROPIC_API_KEY='${FAKE_SK}'\nexport DEEPSEEK_API_KEY=sk-1f6154b${"0".repeat(24)}\n`;
	const verdict = classifyCall({ toolName: "read", input: { path: "~/.zshrc:1-40" } }, "/tmp", config);
	check(verdict.secret && verdict.level === "none", "1: ~/.zshrc is a secret source, not a taint");
	const out = redact(zshrc, verdict.secret, config);
	check(!out.text.includes(FAKE_SK) && !out.text.includes("sk-1f6154b"), "1: keys in rc file redacted");

	check(
		writesRedactedPlaceholder({ toolName: "edit", input: { input: "export KEY=[REDACTED:value]" } }),
		"2: edit writing a placeholder is caught",
	);

	const env = classifyCall({ toolName: "grep", input: { pattern: "TOKEN", path: "deploy/.env;src" } }, "/repo", config);
	check(env.secret, "3: grep over .env is a secret source");
	const kube = redact(`client-key-data: ${"QUJD".repeat(20)}\nGHCR_PULL_TOKEN=${FAKE_GHP}`, false, config);
	check(!kube.text.includes("QUJDQUJD") && !kube.text.includes(FAKE_GHP), "3: kube key and PAT redacted by content");

	check(!redact(`{"token":"${FAKE_JWT}"}`, false, config).text.includes(FAKE_JWT), "4: JWT in bash output redacted");

	const mail = classifyCall({ toolName: "mcp__protonmail_list", input: {} }, "/tmp", config);
	check(mail.level === "personal", "5: mail MCP taints personal");
	const judge = egressVerdict({ toolName: "bash", input: { command: "curl https://api.typesafe.ai/v1 -d @x" } }, "personal", config);
	check(judge === "block", "5: tainted bash call to a model API blocked");

	const invoice = classifyCall({ toolName: "bash", input: { command: "pdftotext ~/Documents/Invoices/z1.pdf -" } }, "/tmp", config);
	check(invoice.level === "personal", "8: invoice path inside a bash command taints");
	const med = classifyCall({ toolName: "read", input: { path: "notes/medical/rx.md" } }, `${HOME}/p`, config);
	check(med.level === "regulated", "relative path resolves against cwd");
}

// --- core: edges ----------------------------------------------------------
{
	check(redact("key AKIAIOSFODNN7EXAMPLE in docs", false, config).count === 0, "AWS doc example key allowlisted");
	check(redact("TOKEN=$GITHUB_TOKEN", false, config).count === 0, "variable references are not secrets");
	const numbered = redact(`1|DB_HOST=db.internal\n*2:STRIPE_SECRET_KEY=sk_live_${"q".repeat(30)}`, true, config);
	check(!numbered.text.includes("db.internal") && !numbered.text.includes("sk_live_"), "line-numbered secret file fully redacted");
	check(redact("plain prose about tokens", true, config).count === 0, "prose untouched even from a secret source");
	check(callPaths({ toolName: "read", input: { path: "https://x.dev/a?q=1" } }, "/tmp").length === 0, "URLs are not paths");
	check(egressVerdict({ toolName: "web_search", input: {} }, "personal", config) === "confirm", "web search asks when personal");
	check(egressVerdict({ toolName: "web_search", input: {} }, "regulated", config) === "block", "web search blocked when regulated");
	check(egressVerdict({ toolName: "web_search", input: {} }, "none", config) === "allow", "untainted egress allowed");

	const taint = new TaintRegistry();
	taint.register("Main", undefined);
	taint.register("0-Scout", "Main");
	taint.register("0-Scout.1-Deep", "0-Scout");
	const raised = taint.raise("0-Scout.1-Deep", "personal", "path x");
	check(raised.length === 3 && taint.get("Main").level === "personal", "child taint propagates to every ancestor");
	taint.register("1-Late", "Main");
	check(taint.get("1-Late").level === "personal", "child of a tainted parent starts tainted");
	check(taint.raise("Main", "personal", "again").length === 0, "taint does not re-raise at the same level");
	taint.clear("Main");
	check(taint.get("Main").level === "none" && taint.anyTainted(), "clear resets one agent only");
}

// --- extension wiring -----------------------------------------------------
type Handler = (event: unknown, ctx: unknown) => unknown;
const local = { provider: "llama.cpp", id: "gemma" };
const hosted = { provider: "anthropic", id: "claude-opus-5-5" };

function harness(agent: { id: string; kind: string; parentId?: string }, cwd = "/tmp/work", entries: unknown[] = []) {
	const handlers: Record<string, Handler> = {};
	const appended: Array<{ type: string; data: unknown }> = [];
	const notices: string[] = [];
	const state = { model: hosted as { provider: string; id: string }, aborted: false };
	const pi = {
		pi: { settings: {} },
		on: (name: string, fn: Handler) => (handlers[name] = fn),
		appendEntry: (type: string, data: unknown) => appended.push({ type, data }),
		setModel: async (model: { provider: string; id: string }) => ((state.model = model), true),
		registerCommand: () => {},
		setLabel: () => {},
	};
	const ctx = {
		cwd,
		hasUI: false,
		agent,
		get model() {
			return state.model;
		},
		models: { resolve: (spec: string) => (spec === "llama.cpp/gemma" ? local : undefined), list: () => [hosted, local] },
		sessionManager: { getEntries: () => entries },
		ui: { notify: (m: string) => notices.push(m), setStatus: () => {}, confirm: async () => false },
		abort: () => (state.aborted = true),
	};
	return { pi, handlers, ctx, state, appended, notices };
}

{
	const taint = new TaintRegistry();
	const main = harness({ id: "Main", kind: "main" });
	privacyRouter(main.pi as never, config, taint);
	await main.handlers.session_start({}, main.ctx);
	check(main.state.model === hosted, "untainted session stays on the hosted model");

	const call = { toolName: "read", toolCallId: "c1", input: { path: "~/.zshrc" } };
	await main.handlers.tool_call(call, main.ctx);
	const result = (await main.handlers.tool_result(
		{ ...call, isError: false, content: [{ type: "text", text: `export X_API_KEY=${FAKE_SK}` }] },
		main.ctx,
	)) as { content: Array<{ text: string }> };
	check(!result.content[0].text.includes(FAKE_SK), "tool_result redacts the key before the model sees it");
	check(main.state.model === hosted, "a redacted secret does not taint");

	const spawnBefore = main.handlers.before_subagent_spawn({}, main.ctx);
	check(spawnBefore === undefined, "untainted parent spawns children unchanged");

	const sub = harness({ id: "0-Mail", kind: "sub", parentId: "Main" });
	privacyRouter(sub.pi as never, config, taint);
	await sub.handlers.session_start({}, sub.ctx);
	const mail = { toolName: "mcp__protonmail_list", toolCallId: "m1", input: {} };
	await sub.handlers.tool_call(mail, sub.ctx);
	await sub.handlers.tool_result({ ...mail, isError: false, content: [{ type: "text", text: "From: recruiter" }] }, sub.ctx);
	check(sub.state.model === local, "mail result moves the subagent to the local model");
	check(offlineValue === true, "models.offline set so auxiliary calls stay local");
	check(sub.appended.some(entry => entry.type === TAINT_ENTRY), "taint persisted as a session entry");

	const payload = main.handlers.before_provider_request({ payload: { messages: ["secret"] } }, main.ctx);
	check(main.state.aborted && JSON.stringify(payload) === "{}", "parent tainted by child: hosted request blocked and emptied");
	await main.handlers.turn_start({}, main.ctx);
	check(main.state.model === local, "parent switches to local at its next turn");
	check(main.handlers.before_provider_request({ payload: {} }, main.ctx) === undefined, "local request passes");

	const spawn = main.handlers.before_subagent_spawn({}, main.ctx) as { model: string[] };
	check(spawn.model[0] === "llama.cpp/gemma", "tainted parent spawns children on the local model");

	const search = (await main.handlers.tool_call({ toolName: "web_search", toolCallId: "w1", input: { query: "x" } }, main.ctx)) as { block: boolean };
	check(search.block === true, "headless tainted session blocks web search");

	main.handlers.session_clear({}, main.ctx);
	sub.handlers.session_clear({}, sub.ctx);
	check(offlineValue === false, "offline override released once nothing is tainted");
}

{
	const taint = new TaintRegistry();
	const saved = [{ type: "custom", customType: TAINT_ENTRY, data: { level: "regulated", reasons: ["path rx"] } }];
	const resumed = harness({ id: "Main", kind: "main" }, "/tmp/work", saved);
	privacyRouter(resumed.pi as never, config, taint);
	await resumed.handlers.session_start({}, resumed.ctx);
	check(resumed.state.model === local, "resumed tainted session starts on the local model");

	const fresh = harness({ id: "Main", kind: "main" }, `${HOME}/projects/jobsearch`);
	privacyRouter(fresh.pi as never, config, new TaintRegistry());
	await fresh.handlers.session_start({}, fresh.ctx);
	check(fresh.state.model === local, "personal project taints from session start");

	const blind = harness({ id: "Main", kind: "main" }, `${HOME}/projects/jobsearch`);
	blind.ctx.models = { resolve: () => undefined, list: () => [hosted] };
	privacyRouter(blind.pi as never, config, new TaintRegistry());
	await blind.handlers.session_start({}, blind.ctx);
	check(blind.state.model === hosted && blind.notices.some(n => n.includes("no local model")), "no local model: user told");
	blind.handlers.before_provider_request({ payload: {} }, blind.ctx);
	check(blind.state.aborted, "no local model: hosted request blocked, never falls back");
}

console.log("\nall privacy-router checks passed");
