import { afterEach, describe, expect, it, vi } from "vitest";
import { visibleWidth } from "@earendil-works/pi-tui";
import { setupBackgroundWidget } from "../background-widget.ts";

describe("setupBackgroundWidget", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("publishes RPC status on startup, changes and ticks, and clears it on exit and cleanup", () => {
		vi.useFakeTimers();
		const ui = { setStatus: vi.fn(), setWidget: vi.fn() };
		const unsubscribe = vi.fn();
		const sessions = [
			{ id: "first", command: "pi", startedAt: new Date(), session: { exited: false } },
			{ id: "second", command: "pi", startedAt: new Date(Date.now() - 5_000), session: { exited: true } },
		];
		const onChange = vi.fn((_listener: () => void) => unsubscribe);
		const cleanup = setupBackgroundWidget({ mode: "rpc", hasUI: true, ui }, { onChange, list: () => sessions });
		const refresh = onChange.mock.calls[0][0];
		expect(ui.setStatus).toHaveBeenLastCalledWith("bg-sessions", "1 background session running (0s)");

		sessions[1].session.exited = false;
		refresh();
		expect(ui.setStatus).toHaveBeenLastCalledWith("bg-sessions", "2 background sessions running (oldest 5s)");
		vi.advanceTimersByTime(10_000);
		expect(ui.setStatus).toHaveBeenLastCalledWith("bg-sessions", "2 background sessions running (oldest 15s)");

		for (const entry of sessions) entry.session.exited = true;
		refresh();
		expect(ui.setStatus).toHaveBeenLastCalledWith("bg-sessions", undefined);
		expect(vi.getTimerCount()).toBe(0);

		sessions[0].session.exited = false;
		refresh();
		expect(vi.getTimerCount()).toBe(1);
		cleanup?.();
		expect(unsubscribe).toHaveBeenCalledOnce();
		expect(vi.getTimerCount()).toBe(0);
		expect(ui.setStatus).toHaveBeenLastCalledWith("bg-sessions", undefined);
		expect(ui.setWidget).not.toHaveBeenCalled();
	});

	it("skips UI registration without a UI or a supported status channel", () => {
		const manager = { onChange: vi.fn(), list: () => [] };
		const ui = { setWidget: vi.fn(), setStatus: vi.fn() };
		expect(setupBackgroundWidget({ hasUI: false, ui }, manager)).toBeNull();
		expect(setupBackgroundWidget({ hasUI: true, mode: "rpc", ui: { setWidget: ui.setWidget } }, manager)).toBeNull();
		expect(manager.onChange).not.toHaveBeenCalled();
		expect(ui.setStatus).not.toHaveBeenCalled();
		expect(ui.setWidget).not.toHaveBeenCalled();
	});

	it("releases local resources before tolerating stale ctx widget removal", () => {
		vi.useFakeTimers();
		const events: string[] = [];
		const unsubscribe = vi.fn();
		const ctx = {
			hasUI: true,
			ui: {
				setWidget: vi.fn((name: string, value: unknown) => {
					expect(name).toBe("bg-sessions");
					events.push(value === undefined ? "set:cleanup" : "set:register");
					if (value === undefined) throw new Error("stale ctx");
				}),
			},
		};
		const sessionManager = {
			onChange: vi.fn(() => () => {
				events.push("unsubscribe");
				unsubscribe();
			}),
			list: vi.fn(() => [{
				id: "bg-1",
				command: "pi \"work\"",
				startedAt: new Date("2026-08-26T00:00:00.000Z"),
				session: { exited: false },
			}]),
		} satisfies Parameters<typeof setupBackgroundWidget>[1];

		const cleanup = setupBackgroundWidget(ctx, sessionManager);
		expect(cleanup).toBeTypeOf("function");
		expect(vi.getTimerCount()).toBe(1);

		expect(() => cleanup?.()).not.toThrow();
		expect(events).toEqual(["set:register", "unsubscribe", "set:cleanup"]);
		expect(unsubscribe).toHaveBeenCalledOnce();
		expect(vi.getTimerCount()).toBe(0);
		expect(ctx.ui.setWidget).toHaveBeenCalledTimes(2);
	});

	it("caps its height, hides completed sessions, and never wraps rows", () => {
		const setWidget = vi.fn();
		const ctx = { hasUI: true, ui: { setWidget } };
		const sessions = Array.from({ length: 10 }, (_, index) => ({
			id: `job-${index}`,
			command: `run a deliberately long command for background job ${index}`,
			reason: `background task ${index}`,
			startedAt: new Date(),
			session: { exited: index < 5 },
		}));
		const sessionManager = {
			onChange: vi.fn(() => () => {}),
			list: vi.fn(() => sessions),
		} satisfies Parameters<typeof setupBackgroundWidget>[1];

		setupBackgroundWidget(ctx, sessionManager);
		const factory = setWidget.mock.calls[0][1] as (tui: unknown, theme: unknown) => { render(width: number): string[] };
		const widget = factory(
			{ terminal: { columns: 44, rows: 24 }, requestRender() {} },
			{ fg: (_color: string, text: string) => text },
		);
		const lines = widget.render(44);

		expect(lines).toHaveLength(4);
		expect(lines.slice(0, 3).every((line) => line.includes("job-5") || line.includes("job-6") || line.includes("job-7"))).toBe(true);
		expect(lines[3]).toContain("+2 more running");
		expect(lines.every((line) => visibleWidth(line) <= 44)).toBe(true);
	});

	it("disappears when every background session has completed", () => {
		const setWidget = vi.fn();
		const ctx = { hasUI: true, ui: { setWidget } };
		const sessionManager = {
			onChange: vi.fn(() => () => {}),
			list: vi.fn(() => [{
				id: "done",
				command: "finished command",
				startedAt: new Date(),
				session: { exited: true },
			}]),
		} satisfies Parameters<typeof setupBackgroundWidget>[1];

		setupBackgroundWidget(ctx, sessionManager);
		const factory = setWidget.mock.calls[0][1] as (tui: unknown, theme: unknown) => { render(width: number): string[] };
		const widget = factory(
			{ terminal: { columns: 80, rows: 24 }, requestRender() {} },
			{ fg: (_color: string, text: string) => text },
		);

		expect(widget.render(80)).toEqual([]);
	});
});
