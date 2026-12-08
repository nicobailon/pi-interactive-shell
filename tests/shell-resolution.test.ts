import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const tempRoots: string[] = [];

afterEach(() => {
	for (const root of tempRoots.splice(0)) {
		rmSync(root, { recursive: true, force: true });
	}
	vi.doUnmock("@earendil-works/pi-coding-agent");
});

describe("trusted Pi shell resolution", () => {
	it("uses project shellPath only when the Pi context trusts the project", async () => {
		if (process.platform === "win32") return;

		const root = mkdtempSync(join(tmpdir(), "interactive-shell-resolution-"));
		tempRoots.push(root);
		const agentDir = join(root, "agent");
		const project = join(root, "project");
		mkdirSync(agentDir, { recursive: true });
		mkdirSync(join(project, ".pi"), { recursive: true });
		writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ shellPath: "/bin/sh" }));
		writeFileSync(join(project, ".pi", "settings.json"), JSON.stringify({ shellPath: "/bin/bash" }));

		vi.resetModules();
		vi.doMock("@earendil-works/pi-coding-agent", async () => ({
			...(await vi.importActual<typeof import("@earendil-works/pi-coding-agent")>("@earendil-works/pi-coding-agent")),
			getAgentDir: () => agentDir,
		}));
		const { resolvePiShell } = await import("../shell-resolution.ts");

		const trusted = resolvePiShell(project, true);
		const untrusted = resolvePiShell(project, false);

		expect(trusted).toMatchObject({ shell: "/bin/bash", args: ["-c"] });
		expect(untrusted).toMatchObject({ shell: "/bin/sh", args: ["-c"] });
	});

	it("rejects Pi shell configurations that require stdin command transport", async () => {
		vi.resetModules();
		vi.doMock("@earendil-works/pi-coding-agent", () => ({
			getAgentDir: () => "/tmp/pi-agent",
			SettingsManager: { create: () => ({ getShellPath: () => "legacy-wsl-bash" }) },
			getShellConfig: () => ({ shell: "legacy-wsl-bash", args: ["-s"], commandTransport: "stdin" }),
		}));
		const { resolvePiShell } = await import("../shell-resolution.ts");

		expect(() => resolvePiShell("/tmp/project", true)).toThrow(
			/which requires stdin command transport.*configure shellPath to a Git Bash executable/,
		);
	});

	it("accepts env command transport, which Pi 1.8 uses for Git Bash on Windows", async () => {
		vi.resetModules();
		const runner = ': "${PI_BASH_COMMAND?missing}"; eval -- "unset PI_BASH_COMMAND; $PI_BASH_COMMAND"';
		vi.doMock("@earendil-works/pi-coding-agent", () => ({
			getAgentDir: () => "/tmp/pi-agent",
			SettingsManager: { create: () => ({ getShellPath: () => undefined }) },
			getShellConfig: () => ({ shell: "C:\\Program Files\\Git\\bin\\bash.exe", args: ["-c", runner], commandTransport: "env" }),
		}));
		const { resolvePiShell } = await import("../shell-resolution.ts");

		expect(resolvePiShell("/tmp/project", true)).toEqual({
			shell: "C:\\Program Files\\Git\\bin\\bash.exe",
			args: ["-c", runner],
			commandTransport: "env",
		});
	});
});

describe("shellInvocation", () => {
	it("appends the command to argv for argv transport", async () => {
		const { shellInvocation } = await import("../shell-resolution.ts");
		expect(shellInvocation({ shell: "/bin/bash", args: ["-c"], commandTransport: "argv" }, "echo hi")).toEqual({
			args: ["-c", "echo hi"],
			env: {},
		});
	});

	it("passes the command in PI_BASH_COMMAND for env transport", async () => {
		const { shellInvocation } = await import("../shell-resolution.ts");
		expect(shellInvocation({ shell: "bash.exe", args: ["-c", "runner"], commandTransport: "env" }, "echo hi")).toEqual({
			args: ["-c", "runner"],
			env: { PI_BASH_COMMAND: "echo hi" },
		});
	});
});
