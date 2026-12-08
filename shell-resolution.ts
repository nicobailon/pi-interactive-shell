import {
	getAgentDir,
	getShellConfig,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";

// Pi's SHELL_COMMAND_ENV_VAR, not imported: Pi before 1.8 does not export it.
const SHELL_COMMAND_ENV_VAR = "PI_BASH_COMMAND";

/**
 * Shell configuration resolved once at a new-session launch boundary.
 *
 * A PTY's stdin belongs to the user, so resolvePiShell() rejects stdin transport.
 */
export interface ResolvedShellConfig {
	readonly shell: string;
	readonly args: readonly string[];
	/** Absent means `argv`. */
	readonly commandTransport?: "argv" | "env";
}

/** Arguments and extra environment that start `command` under `config`. */
export function shellInvocation(
	config: ResolvedShellConfig,
	command: string,
): { args: string[]; env: Record<string, string> } {
	if (config.commandTransport === "env") {
		return { args: [...config.args], env: { [SHELL_COMMAND_ENV_VAR]: command } };
	}
	return { args: [...config.args, command], env: {} };
}

/**
 * Resolve the same trusted Bash selection Pi uses for its shell tool.
 *
 * `projectCwd` must be Pi's trusted context project, not an arbitrary command
 * cwd supplied by the caller. The settings manager reads settings once here;
 * callers should pass the returned immutable config through the launch path.
 */
export function resolvePiShell(projectCwd: string, projectTrusted: boolean): ResolvedShellConfig {
	const settingsManager = SettingsManager.create(projectCwd, getAgentDir(), { projectTrusted });
	const shellConfig = getShellConfig(settingsManager.getShellPath());
	// Typed as string: Pi versions before 1.8 declare only "argv" | "stdin".
	const transport: string = shellConfig.commandTransport ?? "argv";

	if (transport !== "argv" && transport !== "env") {
		throw new Error(
			`Pi selected "${shellConfig.shell}", which requires ${transport} command transport. `
			+ "interactive_shell PTYs support argv or env command transport; configure shellPath to a Git Bash executable instead.",
		);
	}
	if (!shellConfig.shell || shellConfig.args.length === 0) {
		throw new Error("Pi returned an invalid shell configuration: a shell executable and argv are required.");
	}

	return Object.freeze({
		shell: shellConfig.shell,
		args: Object.freeze([...shellConfig.args]),
		commandTransport: transport,
	});
}
