import { useEffect, useState, type ReactNode } from 'react'
import { diagnosticReport, useBrowserDiagnostics } from './diagnostics'
import styles from './Progress.module.css'

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const bytes = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MiB`

export default function BrowserProgress({ actions, error, run, runDisabled }: {
  actions?: ReactNode; error?: string; run?: () => Promise<void>; runDisabled?: boolean
}) {
  const data = useBrowserDiagnostics()
  const [now, setNow] = useState(Date.now())
  const busy = data.mode === 'preparing' || data.mode === 'running'
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [busy])
  const elapsed = data.mode === 'running' ? Math.max(0, now - (data.runStartedAt ?? now))
    : data.mode === 'preparing' ? Math.max(0, now - data.startedAt) : data.runMs ?? data.bootMs
  const percent = data.image.total ? Math.min(100, 100 * data.image.covered / data.image.total) : undefined
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(diagnosticReport(), null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url; link.download = 'local-playwright-timings.json'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <section className={styles.card} aria-label="Execution progress" data-testid="execution-progress" data-state={data.mode}>
    <div className={styles.heading}>
      <div>
        <div className={styles.eyebrow}><span className={`${styles.dot} ${busy ? styles.pulse : ''}`} />Browser runtime</div>
        <p role="status" aria-live="polite" className={styles.headline}>{data.label}</p>
      </div>
      <div className={styles.actions}>{elapsed !== undefined && <span className={styles.elapsed}>
        {data.mode === 'ready' ? `Booted in ${seconds(data.bootMs ?? elapsed)}` : seconds(elapsed)}
      </span>}{actions}</div>
    </div>
    <div className={styles.stageStrip} aria-label="Execution stages">
      <span data-active={data.mode === 'preparing'} data-done={data.bootMs !== undefined}>01 <b>Load runtime</b></span>
      <span data-active={data.mode === 'preparing' && ['start', 'instantiate', 'memory'].includes(data.kernel.stage ?? '')} data-done={data.bootMs !== undefined}>02 <b>Boot Linux</b></span>
      <span data-active={data.mode === 'running'} data-done={data.mode === 'success'}>03 <b>{data.mode === 'ready' ? 'Click Run' : 'Run Playwright'}</b></span>
    </div>
    {data.mode === 'preparing' && data.kernel.stage === 'download' && <div className={styles.runtimeDownload}>
      <div className={styles.metricLine}><span>Linux runtime</span><span>{bytes(data.kernel.loaded)}{data.kernel.total ? ` / ${bytes(data.kernel.total)}` : ' received'}</span></div>
      <progress aria-label="Linux runtime download" max={data.kernel.total ?? 1}
        value={data.kernel.total ? Math.min(data.kernel.loaded, data.kernel.total) : undefined} />
    </div>}
    {data.mode === 'ready' && <div className={styles.readyPrompt}>
      <p>Startup is complete. Click Run to execute the code in the editor.</p>
      {run && <button className={styles.runButton} onClick={run} disabled={runDisabled}>Run code</button>}
    </div>}
    <div className={styles.metrics}>
      <span>{data.runs === 0 && data.mode === 'ready' ? 'No programs run yet' : <>Completed runs <b>{data.runs}</b></>}</span>
    </div>
    {(error || data.error) && <p role="alert" className={styles.error}>{error || data.error}</p>}
    <details className={styles.details}>
      <summary>Show timing timeline</summary>
      <p className={styles.explanation}>Live stages use the page clock. Program timings below are reported by the guest.
        Image data is read on demand; accessing the entire image is not required.
        Image coverage is not startup progress or download completion.
        Response bytes include cache-served and repeated reads, not just network traffic.</p>
      {data.programTimings.length > 0 && <dl className={styles.programTimings}>
        {data.programTimings.map((timing, i) => <div key={i}><dt>{timing.label}</dt><dd>{seconds(timing.durationMs)}</dd></div>)}
      </dl>}
      <div className={styles.timeline} role="log" aria-label="Execution timeline">
        {data.rows.map(row => <div key={row.id} className={styles.timelineRow}>
          <span className={styles.clock}>{row.scope === 'boot' ? 'Boot' : 'Run'} +{seconds(row.elapsedMs)}</span>
          <span>{row.label}</span>
        </div>)}
      </div>
      <dl className={styles.debugGrid}>
        <div><dt>Isolation</dt><dd>{crossOriginIsolated ? 'Enabled' : 'Unavailable'}</dd></div>
        <div><dt>Image observer</dt><dd>{data.image.available ? 'Connected to this session' : 'Unavailable'}</dd></div>
        <div><dt>Image data accessed</dt><dd data-testid="image-progress-bytes">
          {bytes(data.image.covered)}{data.image.total ? ` / ${bytes(data.image.total)}` : ''}
          {percent !== undefined && <span className={styles.muted}> · {percent.toFixed(1)}% of the image</span>}
        </dd></div>
        <div><dt>Image reads</dt><dd>{data.image.requests} completed or started · {data.image.active} active</dd></div>
        <div><dt>Guest allocation</dt><dd>{data.cpus ?? '—'} CPUs · {data.memoryMiB ? `${data.memoryMiB} MiB` : '—'} configured</dd></div>
        <div><dt>Response bytes served</dt><dd>{bytes(data.image.received)}</dd></div>
        <div><dt>Image read errors</dt><dd>{data.image.errors}</dd></div>
        <div><dt>Transport</dt><dd>{data.transport ?? 'Starting'}</dd></div>
        <div><dt>Session</dt><dd>{data.sessionId?.slice(0, 8) ?? 'Starting'}</dd></div>
      </dl>
      {(data.image.limited || data.image.available === false) && <p className={styles.explanation}>
        {data.image.limited ? 'Observer limit reached; image counts are partial.' : 'Detailed image statistics unavailable on this host.'}
      </p>}
      {data.logs.length > 0 && <details className={styles.runtimeLogs}><summary>Runtime messages (first 60)</summary>
        <pre>{data.logs.map(log => log.text).join('\n')}</pre></details>}
      <div className={styles.exportRow}><button onClick={download}>Download timings</button>
        <span>Debug report · stages, image reads and environment. No code or program output.</span></div>
    </details>
  </section>
}
