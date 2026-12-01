import { Component, type ErrorInfo, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { logUiError, DEVTOOLS_SHORTCUT, devtoolsEnabled } from "../lib/ui-health";

interface State {
  error: Error | null;
  copied: boolean;
}

/**
 * Top-level safety net. Without it, any render error unmounts the whole React
 * tree and the window is left blank with no way back. Instead: log it to
 * ui.log and show a recover screen (reload / copy details / open the log).
 * Plain inline styles + theme tokens only, so it renders even if app CSS is
 * what broke.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logUiError(`React crash: ${error.name}: ${error.message}\n${error.stack ?? ""}\ncomponent stack:${info.componentStack ?? ""}`);
  }

  private details() {
    const e = this.state.error;
    return e ? `${e.name}: ${e.message}\n\n${e.stack ?? ""}` : "";
  }

  render() {
    const { error, copied } = this.state;
    if (!error) return this.props.children;
    const btn: React.CSSProperties = {
      height: 34,
      padding: "0 14px",
      borderRadius: 10,
      fontSize: 13,
      fontWeight: 500,
      cursor: "pointer",
      border: "none",
    };
    return (
      <div
        style={{
          height: "100%",
          display: "grid",
          placeItems: "center",
          background: "var(--outer, #161616)",
          color: "var(--ink, #f3f3f3)",
          fontFamily: "var(--font-ui, system-ui)",
          padding: 24,
          borderRadius: "var(--window-radius, 0)",
        }}
      >
        <div style={{ width: 460, maxWidth: "100%", background: "var(--raised, #303030)", borderRadius: 16, padding: 24, boxShadow: "var(--shadow-pop)" }}>
          <div style={{ fontSize: 18, fontWeight: 600 }}>Something went wrong</div>
          <div style={{ marginTop: 6, fontSize: 13, color: "var(--mut, #9a9a9a)", lineHeight: 1.45 }}>
            FDM hit an unexpected error and stopped drawing this window. Your downloads keep running in the background. Reload
            to get back in - the error was saved to the log.
          </div>
          <pre
            style={{
              marginTop: 14,
              maxHeight: 140,
              overflow: "auto",
              background: "var(--well, #292929)",
              borderRadius: 10,
              padding: 10,
              fontSize: 11.5,
              whiteSpace: "pre-wrap",
              userSelect: "text",
            }}
          >
            {error.name}: {error.message}
          </pre>
          <div style={{ marginTop: 16, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button style={{ ...btn, background: "var(--acc, #f3f3f3)", color: "var(--onacc, #111)" }} onClick={() => location.reload()}>
              Reload FDM
            </button>
            <button
              style={{ ...btn, background: "var(--well, #292929)", color: "var(--ink, #f3f3f3)" }}
              onClick={() => {
                void navigator.clipboard?.writeText(this.details()).then(() => this.setState({ copied: true }));
              }}
            >
              {copied ? "Copied" : "Copy details"}
            </button>
            <button
              style={{ ...btn, background: "var(--well, #292929)", color: "var(--ink, #f3f3f3)" }}
              onClick={() => {
                void invoke<string>("ui_log_dir")
                  .then((dir) => invoke("reveal_path", { path: dir }))
                  .catch(() => {});
              }}
            >
              Open log folder
            </button>
            {devtoolsEnabled() && <span style={{ fontSize: 12, color: "var(--mut, #9a9a9a)" }}>Dev tools: {DEVTOOLS_SHORTCUT}</span>}
          </div>
        </div>
      </div>
    );
  }
}
