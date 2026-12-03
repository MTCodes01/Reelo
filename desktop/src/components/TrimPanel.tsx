import React, { useEffect, useRef, useState } from "react";
import { RotateCcw, Scissors } from "lucide-react";
import { formatDuration, parseTimestamp } from "../utils";

interface TrimPanelProps {
  duration: number;
  startTime: number;
  endTime: number;
  enabled: boolean;
  onChangeRange: (start: number, end: number) => void;
  onToggleEnabled: (enabled: boolean) => void;
  onReset: () => void;
}

export const TrimPanel: React.FC<TrimPanelProps> = ({
  duration,
  startTime,
  endTime,
  enabled,
  onChangeRange,
  onToggleEnabled,
  onReset,
}) => {
  const timelineRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<"start" | "end" | null>(null);
  const [startText, setStartText] = useState(formatDuration(startTime));
  const [endText, setEndText] = useState(formatDuration(endTime));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setStartText(formatDuration(startTime));
    setEndText(formatDuration(endTime));
  }, [startTime, endTime]);

  useEffect(() => {
    if (!dragging || duration <= 0) return;

    const handleMove = (clientX: number) => {
      const el = timelineRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const sec = Math.round(ratio * duration);
      if (dragging === "start") {
        onChangeRange(Math.max(0, Math.min(endTime - 1, sec)), endTime);
      } else {
        onChangeRange(startTime, Math.max(startTime + 1, Math.min(duration, sec)));
      }
      setErrorMsg(null);
    };

    const onMouseMove = (e: MouseEvent) => handleMove(e.clientX);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) handleMove(e.touches[0].clientX);
    };
    const onUp = () => setDragging(null);

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("touchmove", onTouchMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchend", onUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchend", onUp);
    };
  }, [dragging, duration, startTime, endTime, onChangeRange]);

  const commitStart = () => {
    const parsed = parseTimestamp(startText);
    if (parsed === null || parsed < 0 || parsed >= endTime) {
      setErrorMsg("Start time must be less than end time (MM:SS).");
      setStartText(formatDuration(startTime));
      return;
    }
    setErrorMsg(null);
    onChangeRange(parsed, endTime);
  };

  const commitEnd = () => {
    const parsed = parseTimestamp(endText);
    if (parsed === null || parsed <= startTime || (duration > 0 && parsed > duration)) {
      setErrorMsg(`End time must be between start and ${formatDuration(duration)}.`);
      setEndText(formatDuration(endTime));
      return;
    }
    setErrorMsg(null);
    onChangeRange(startTime, parsed);
  };

  const safeDur = Math.max(1, duration);
  const startPct = duration > 0 ? (startTime / safeDur) * 100 : 0;
  const endPct = duration > 0 ? (endTime / safeDur) * 100 : 100;
  const clipLen = Math.max(0, endTime - startTime);

  return (
    <div className="trim-panel">
      <div className="trim-top">
        <div className="trim-title">
          <Scissors size={14} />
          <span>Trim Range</span>
          <span className="trim-badge">
            {duration > 0 ? `Clip ${formatDuration(clipLen)}` : "Load URL first"}
          </span>
        </div>
        <div className="trim-controls">
          <label className="switch-label">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => onToggleEnabled(e.target.checked)}
            />
            <span>{enabled ? "Enabled" : "Disabled"}</span>
          </label>
          <button type="button" className="ghost-btn" onClick={onReset} title="Reset to full duration">
            <RotateCcw size={13} />
            Reset
          </button>
        </div>
      </div>

      <div
        ref={timelineRef}
        className={`trim-track ${duration <= 0 ? "disabled" : ""}`}
        onClick={(e) => {
          if (duration <= 0 || (e.target as HTMLElement).closest(".trim-handle")) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const sec = Math.round(
            Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * duration
          );
          if (Math.abs(sec - startTime) <= Math.abs(sec - endTime)) {
            onChangeRange(Math.min(sec, endTime - 1), endTime);
          } else {
            onChangeRange(startTime, Math.max(sec, startTime + 1));
          }
        }}
      >
        <div
          className="trim-highlight"
          style={{ left: `${startPct}%`, width: `${Math.max(0, endPct - startPct)}%` }}
        />
        <button
          type="button"
          className="trim-handle"
          style={{ left: `${startPct}%` }}
          aria-label="Trim start"
          onMouseDown={(e) => {
            e.preventDefault();
            if (duration > 0) setDragging("start");
          }}
        />
        <button
          type="button"
          className="trim-handle"
          style={{ left: `${endPct}%` }}
          aria-label="Trim end"
          onMouseDown={(e) => {
            e.preventDefault();
            if (duration > 0) setDragging("end");
          }}
        />
      </div>

      <div className="trim-inputs">
        <label className="time-box">
          <span>Start</span>
          <input
            type="text"
            value={startText}
            onChange={(e) => setStartText(e.target.value)}
            onBlur={commitStart}
            onKeyDown={(e) => e.key === "Enter" && commitStart()}
            disabled={duration <= 0}
          />
        </label>
        <label className="time-box">
          <span>End</span>
          <input
            type="text"
            value={endText}
            onChange={(e) => setEndText(e.target.value)}
            onBlur={commitEnd}
            onKeyDown={(e) => e.key === "Enter" && commitEnd()}
            disabled={duration <= 0}
          />
        </label>
      </div>

      {errorMsg && <div className="inline-error">{errorMsg}</div>}
    </div>
  );
};
