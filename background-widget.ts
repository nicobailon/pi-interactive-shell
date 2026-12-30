import { truncateToWidth } from "@earendil-works/pi-tui";
import { formatDuration, hasTerminalUI } from "./types.ts";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import type { InteractiveShellCoordinator } from "./runtime-coordinator.ts";

type BackgroundWidgetContext = Pick<ExtensionContext, "hasUI"> & Partial<Pick<ExtensionContext, "mode">> & {
	ui: Partial<Pick<ExtensionContext["ui"], "setWidget" | "setStatus">>;
};
type BackgroundWidgetSession = {
	id: string;
	command: string;
	reason?: string;
	startedAt: Date;
	session: { exited: boolean };
};
type BackgroundWidgetSessionManager = {
	onChange: (listener: () => void) => () => void;
	list: () => BackgroundWidgetSession[];
};
type BackgroundWidgetCoordinator = Pick<InteractiveShellCoordinator, "getMonitorSessionState">;

export function setupBackgroundWidget(
	ctx: BackgroundWidgetContext,
	sessionManager: BackgroundWidgetSessionManager,
	coordinator?: BackgroundWidgetCoordinator,
): (() => void) | null {
	if (!ctx.hasUI) return null;
	const setWidget = hasTerminalUI(ctx) ? ctx.ui.setWidget?.bind(ctx.ui) : undefined;
	const setStatus = setWidget ? undefined : ctx.ui.setStatus?.bind(ctx.ui);
	if (!setWidget && !setStatus) return null;

	let durationTimer: ReturnType<typeof setInterval> | null = null;
	let tuiRef: { requestRender: () => void } | null = null;

	function refresh() {
		const running = sessionManager.list().filter((s) => !s.session.exited);
		if (running.length && !durationTimer) {
			durationTimer = setInterval(refresh, 10_000);
		} else if (!running.length && durationTimer) {
			clearInterval(durationTimer);
			durationTimer = null;
		}
		if (setStatus) {
			if (!running.length) return setStatus("bg-sessions", undefined);
			const oldest = Math.min(...running.map((s) => s.startedAt.getTime()));
			const duration = formatDuration(Date.now() - oldest);
			setStatus("bg-sessions", running.length === 1
				? `1 background session running (${duration})`
				: `${running.length} background sessions running (oldest ${duration})`);
		} else {
			tuiRef?.requestRender();
		}
	}

	setWidget?.(
		"bg-sessions",
		(tui: TUI, theme: Theme) => {
			tuiRef = tui;
			return {
				render: (width: number) => {
					const sessions = sessionManager.list().filter((session) => !session.session.exited);
					if (sessions.length === 0) return [];
					const cols = width || tui.terminal?.columns || 120;
					const terminalRows = tui.terminal?.rows || 24;
					const maxRows = Math.max(2, Math.min(6, Math.floor(terminalRows * 0.2)));
					const visibleCount = sessions.length > maxRows ? maxRows - 1 : maxRows;
					const visibleSessions = sessions.slice(0, visibleCount);
					const lines: string[] = [];
					for (const s of visibleSessions) {
						const monitorState = coordinator?.getMonitorSessionState(s.id);
						const dot = monitorState ? theme.fg("accent", "◆") : theme.fg("accent", "●");
						const id = theme.fg("dim", s.id);
						const cmd = s.command.replace(/\s+/g, " ").trim();
						const reasonText = s.reason?.replace(/\s+/g, " ").trim();
						const reason = reasonText ? theme.fg("dim", ` · ${reasonText}`) : "";
						const statusText = monitorState
							? `${monitorState.status === "running" ? "monitoring" : "monitor-stopped"}${monitorState.eventCount > 0 ? ` e:${monitorState.eventCount}` : ""}`
							: "running";
						const status = monitorState ? theme.fg("accent", statusText) : theme.fg("success", statusText);
						const duration = theme.fg("dim", formatDuration(Date.now() - s.startedAt.getTime()));
						const strategy = monitorState ? theme.fg("dim", ` · ${monitorState.strategy}`) : "";
						const oneLine = ` ${dot} ${id}  ${status} ${duration}${strategy}  ${cmd}${reason}`;
						lines.push(truncateToWidth(oneLine, cols, "…"));
					}
					if (sessions.length > visibleSessions.length) {
						const hiddenCount = sessions.length - visibleSessions.length;
						lines.push(truncateToWidth(theme.fg("dim", ` … +${hiddenCount} more running · /attach to view all`), cols, "…"));
					}
					return lines;
				},
				invalidate: () => {},
			};
		},
		{ placement: "belowEditor" },
	);

	const unsubscribe = sessionManager.onChange(refresh);
	refresh();

	return () => {
		unsubscribe();
		if (durationTimer) {
			clearInterval(durationTimer);
			durationTimer = null;
		}
		try {
			if (setStatus) setStatus("bg-sessions", undefined);
			else setWidget?.("bg-sessions", undefined);
		} catch {
			// The session ctx can be stale during replacement. Local cleanup is already done.
		}
	};
}
