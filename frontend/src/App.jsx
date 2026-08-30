import React, { useEffect, useRef, useState } from "react";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8787";

const PROVIDER_ORDER = ["gemini", "codex", "claude"];

function StatusTile({ id, info }) {
  if (!info) return null;
  const connected = info.connected;
  return (
    <div className={`tile tile--${id} ${connected ? "is-connected" : "is-offline"}`}>
      <div className="tile__row">
        <span className="tile__dot" />
        <span className="tile__label">{info.label}</span>
      </div>
      <div className="tile__meta">
        {info.freeTier ? (
          connected ? (
            <span>{info.remaining}/{info.cap} free requests left today</span>
          ) : (
            <span>not connected — log in via its CLI</span>
          )
        ) : (
          <span>no automated free path — manual only</span>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const [status, setStatus] = useState({});
  const [taskText, setTaskText] = useState("");
  const [log, setLog] = useState([]);
  const [activeProvider, setActiveProvider] = useState(null);
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);
  const [reasoning, setReasoning] = useState(null);
  const sourceRef = useRef(null);

  async function refreshStatus() {
    try {
      const res = await fetch(`${API_URL}/api/providers/status`);
      const data = await res.json();
      setStatus(data);
    } catch {
      // Backend unreachable - leave last known status in place.
    }
  }

  useEffect(() => {
    refreshStatus();
    const interval = setInterval(refreshStatus, 15000);
    return () => clearInterval(interval);
  }, []);

  async function runTask(e) {
    e.preventDefault();
    if (!taskText.trim() || running) return;

    setLog([]);
    setResult(null);
    setError(null);
    setRunning(true);
    setActiveProvider(null);
    setReasoning(null);

    try {
      const res = await fetch(`${API_URL}/api/task`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: taskText })
      });
      const data = await res.json();

      if (!data.taskId) {
        setError(data.error || "Could not start task.");
        setRunning(false);
        return;
      }

      const es = new EventSource(`${API_URL}/api/task/${data.taskId}/stream`);
      sourceRef.current = es;

      es.addEventListener("routing", (evt) => {
        const payload = JSON.parse(evt.data);
        if (payload.leaderId) setActiveProvider(payload.leaderId);
        if (payload.meta?.reasoning) setReasoning(payload.meta.reasoning);
      });

      es.addEventListener("handoff", (evt) => {
        const payload = JSON.parse(evt.data);
        setActiveProvider(payload.providerId);
      });

      es.addEventListener("log", (evt) => {
        const payload = JSON.parse(evt.data);
        setLog((prev) => [...prev, payload.line]);
      });

      es.addEventListener("error", (evt) => {
        const payload = JSON.parse(evt.data);
        setError(payload.message);
      });

      es.addEventListener("done", (evt) => {
        const payload = JSON.parse(evt.data);
        setResult(payload.result);
        setRunning(false);
        es.close();
        refreshStatus();
      });
    } catch (err) {
      setError(err.message);
      setRunning(false);
    }
  }

  return (
    <div className="page">
      <header className="header">
        <div className="header__mark">◈</div>
        <div>
          <h1 className="header__title">Relay</h1>
          <p className="header__subtitle">one console, three logged-in agents, one leader at a time</p>
        </div>
      </header>

      <section className="tiles">
        {PROVIDER_ORDER.map((id) => (
          <StatusTile key={id} id={id} info={status[id]} />
        ))}
      </section>

      <section className="track">
        <div className="track__line" />
        {PROVIDER_ORDER.filter((id) => id !== "claude").map((id) => (
          <div
            key={id}
            className={`track__baton track__baton--${id} ${activeProvider === id ? "is-active" : ""}`}
          >
            {activeProvider === id ? "holding the task" : ""}
          </div>
        ))}
      </section>
      {reasoning && <p className="reasoning">router: {reasoning}</p>}

      <form className="console" onSubmit={runTask}>
        <label className="console__label" htmlFor="task">give it an idea or a command</label>
        <textarea
          id="task"
          className="console__input"
          rows={4}
          placeholder="e.g. draft landing page copy and implement the pricing table component"
          value={taskText}
          onChange={(e) => setTaskText(e.target.value)}
        />
        <button className="console__submit" type="submit" disabled={running}>
          {running ? "relaying…" : "run"}
        </button>
      </form>

      {error && <div className="banner banner--error">{error}</div>}

      {log.length > 0 && (
        <section className="log">
          <h2 className="log__title">live log</h2>
          <div className="log__body">
            {log.map((line, i) => (
              <div key={i} className="log__line">{line}</div>
            ))}
          </div>
        </section>
      )}

      {result && (
        <section className="result">
          <h2 className="result__title">final output</h2>
          <pre className="result__body">{result}</pre>
        </section>
      )}
    </div>
  );
}
