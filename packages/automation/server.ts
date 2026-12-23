import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { RequestHandler, Router } from 'express'
import { atomic } from '../../apps/api/db'
import { ApiError, audit } from '../../apps/api/model'
import { description, testKeys, type Definition, type Report, type Workflow } from './model'
import { allowOrigin, definition, permittedPlan, startRequest } from './policy'
import { execute } from './runner'

const schema = `
CREATE TABLE IF NOT EXISTS automation_workflows(
  siteId TEXT NOT NULL REFERENCES sites ON DELETE CASCADE,
  id TEXT NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL, updated INTEGER NOT NULL,
  origin TEXT NOT NULL, sessionId TEXT, startPath TEXT NOT NULL,
  PRIMARY KEY(siteId,id),
  FOREIGN KEY(siteId,sessionId) REFERENCES sessions(siteId,id) ON DELETE CASCADE
) STRICT;
CREATE TABLE IF NOT EXISTS automation_steps(
  siteId TEXT NOT NULL, workflowId TEXT NOT NULL, position INTEGER NOT NULL,
  step TEXT NOT NULL CHECK(json_valid(step)), PRIMARY KEY(siteId,workflowId,position),
  FOREIGN KEY(siteId,workflowId) REFERENCES automation_workflows(siteId,id) ON DELETE CASCADE
) STRICT;
CREATE TABLE IF NOT EXISTS automation_runs(
  siteId TEXT NOT NULL REFERENCES sites ON DELETE CASCADE, id TEXT NOT NULL,
  workflowId TEXT, version INTEGER, name TEXT NOT NULL, sessionId TEXT,
  start INTEGER NOT NULL, finish INTEGER, status TEXT NOT NULL, kind TEXT NOT NULL,
  details TEXT NOT NULL CHECK(json_valid(details)), PRIMARY KEY(siteId,id),
  FOREIGN KEY(siteId,sessionId) REFERENCES sessions(siteId,id) ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS runs_start ON automation_runs(siteId,start DESC);
CREATE INDEX IF NOT EXISTS runs_session ON automation_runs(siteId,sessionId);
CREATE TABLE IF NOT EXISTS automation_results(
  siteId TEXT NOT NULL, runId TEXT NOT NULL, position INTEGER NOT NULL,
  result TEXT NOT NULL CHECK(json_valid(result)), image BLOB,
  PRIMARY KEY(siteId,runId,position),
  FOREIGN KEY(siteId,runId) REFERENCES automation_runs(siteId,id) ON DELETE CASCADE
) STRICT;`

export function automation(router: Router, db: DatabaseSync) {
  db.exec(schema)
  db.prepare("UPDATE automation_runs SET status='stopped',finish=? WHERE status='running'").run(Date.now())
  db.exec(`UPDATE automation_results SET result=json_set(result,'$.status','skipped')
    WHERE result->>'status' IN ('pending','running')`)
  const active = new Map<string, { id: string; control: AbortController }>()
  const summary = 'id,workflowId,version,name,sessionId,start,finish,status,kind'
  const findSteps = db.prepare(
    'SELECT step FROM automation_steps WHERE siteId=? AND workflowId=? ORDER BY position',
  )
  function load(siteId: string, id: string): Workflow & { origin: string } {
    const row = db.prepare('SELECT * FROM automation_workflows WHERE siteId=? AND id=?').get(siteId, id)
    if (!row) throw new ApiError(404, 'Workflow not found')
    return {
      id,
      name: String(row.name),
      version: Number(row.version),
      updated: Number(row.updated),
      startPath: String(row.startPath),
      origin: String(row.origin),
      sessionId: row.sessionId ? String(row.sessionId) : undefined,
      steps: findSteps.all(siteId, id).map((r) => JSON.parse(String(r.step))),
    }
  }
  router.get('/workflows', (req, res) => {
    const { site } = req
    const rows = db
      .prepare('SELECT id FROM automation_workflows WHERE siteId=? ORDER BY updated DESC')
      .all(site.id)
    res.json({ allowed: allowOrigin(site), workflows: rows.map((row) => load(site.id, String(row.id))) })
  })

  const save: RequestHandler = (req, res) => {
    const { site, user } = req
    const parsed = definition.safeParse(req.body)
    if (!parsed.success) {
      const cause = parsed.error.issues[0]?.message || ''
      throw new ApiError(
        400,
        cause.startsWith('Step ')
          ? cause
          : 'Check the name, safe paths, step timeouts and public labels. Use no personal data or secrets.',
      )
    }
    const { name, startPath, steps, sessionId, version } = parsed.data
    const updating = req.method === 'PUT'
    const id = updating ? String(req.params.id) : randomUUID()
    if (sessionId && !db.prepare('SELECT 1 FROM sessions WHERE siteId=? AND id=?').get(site.id, sessionId))
      throw new ApiError(404, 'Recording no longer available for this site.')
    const origin = new URL(site.url).origin
    atomic(db, () => {
      if (updating) {
        const update = db
          .prepare(
            `UPDATE automation_workflows SET name=?,startPath=?,sessionId=?,origin=?,updated=?,version=version+1
          WHERE siteId=? AND id=? AND version=?`,
          )
          .run(name, startPath, sessionId ?? null, origin, Date.now(), site.id, id, version ?? 0)
        if (!update.changes) throw new ApiError(409, 'Workflow changed. Reload before saving.')
        db.prepare('DELETE FROM automation_steps WHERE siteId=? AND workflowId=?').run(site.id, id)
      } else
        db.prepare('INSERT INTO automation_workflows VALUES(?,?,?,1,?,?,?,?)').run(
          site.id,
          id,
          name,
          Date.now(),
          origin,
          sessionId ?? null,
          startPath,
        )
      const insert = db.prepare('INSERT INTO automation_steps VALUES(?,?,?,?)')
      steps.forEach((step, i) => insert.run(site.id, id, i, JSON.stringify(step)))
      audit(db, user.id, updating ? 'workflow.update' : 'workflow.create', site.orgId, site.id)
    })
    res.status(updating ? 200 : 201).json(load(site.id, id))
  }
  router.post('/workflows', save)
  router.put('/workflows/:id', save)
  router.get('/runs', (req, res) => {
    const sessionId = req.query.sessionId
    if (sessionId && typeof sessionId !== 'string') throw new ApiError(400, 'Invalid session filter.')
    const sql =
      'SELECT ' +
      summary +
      ' FROM automation_runs WHERE siteId=?' +
      (sessionId ? ' AND sessionId=?' : '') +
      ' ORDER BY start DESC LIMIT 100'
    res.json({ runs: db.prepare(sql).all(req.site.id, ...(sessionId ? [sessionId] : [])) })
  })
  router.get('/runs/:id', (req, res) => {
    const { site } = req,
      id = req.params.id
    const row = db
      .prepare('SELECT ' + summary + ',details FROM automation_runs WHERE siteId=? AND id=?')
      .get(site.id, id)
    if (!row) throw new ApiError(404, 'Report not found.')
    const { details, ...run } = row
    const results = db
      .prepare('SELECT result FROM automation_results WHERE siteId=? AND runId=? ORDER BY position')
      .all(site.id, id)
      .map((row) => JSON.parse(String(row.result)))
    res.json({ ...run, ...JSON.parse(String(details)), results })
  })
  router.get('/runs/:id/images/:step', (req, res) => {
    const row = db
      .prepare('SELECT image FROM automation_results WHERE siteId=? AND runId=? AND position=?')
      .get(req.site.id, req.params.id, Number(req.params.step))
    if (!row?.image) throw new ApiError(404, 'No preview available.')
    res
      .set('Cache-Control', 'no-store')
      .type('image/jpeg')
      .send(Buffer.from(row.image as Uint8Array))
  })
  router.post('/runs/:id/stop', (req, res) => {
    const job = active.get(req.site.id)
    if (!job || job.id !== req.params.id) throw new ApiError(404, 'Job is no longer running.')
    job.control.abort()
    audit(db, req.user.id, 'run.stop', req.site.orgId, req.site.id)
    res.status(202).json({ ok: true })
  })

  const putResult = db.prepare(`INSERT INTO automation_results VALUES(?,?,?,?,NULL)
    ON CONFLICT(siteId,runId,position) DO UPDATE SET result=excluded.result`)
  router.post('/runs', (req, res) => {
    const { site, user } = req
    const parsed = startRequest.safeParse(req.body)
    if (!parsed.success)
      throw new ApiError(400, 'Review every step and confirm approval. Use only synthetic test inputs.')
    if (!allowOrigin(site))
      throw new ApiError(403, 'Add the registered loopback origin to TEST_ORIGINS first.')
    if (active.has(site.id) || active.size >= 2)
      throw new ApiError(409, 'A browser test is still running. Try again when it finishes.')
    const body = parsed.data
    const saved = 'workflowId' in body ? load(site.id, body.workflowId) : null
    if (
      saved &&
      (('version' in body && saved.version !== body.version) || saved.origin !== new URL(site.url).origin)
    )
      throw new ApiError(409, 'Workflow or site changed. Review and save again.')
    const plan: Definition = saved || {
      name: 'Page quality check',
      startPath: new URL(site.url).pathname,
      steps: [],
    }
    const values = 'values' in body ? body.values : {}
    if (!permittedPlan(site, plan))
      throw new ApiError(403, 'Path outside the allowed sandbox or excluded by privacy settings.')
    if (testKeys(plan.steps).some((key) => !Object.hasOwn(values, key)))
      throw new ApiError(400, 'Enter all synthetic test values.')
    const id = randomUUID()
    const report: Report = {
      id,
      workflowId: saved?.id ?? null,
      version: saved?.version ?? null,
      sessionId: plan.sessionId ?? null,
      name: plan.name,
      start: Date.now(),
      finish: null,
      status: 'running',
      kind: saved ? 'test' : 'scan',
      issues: [],
      pages: [],
      results: [
        { label: 'Open ' + plan.startPath, expected: 'HTTP 2xx', status: 'pending' },
        ...plan.steps.map((step) => ({
          label: step.action,
          expected: description(step),
          status: 'pending' as const,
        })),
      ],
    }
    atomic(db, () => {
      db.prepare("INSERT INTO automation_runs VALUES(?,?,?,?,?,?,?,?,?,?,'{}')").run(
        site.id,
        id,
        report.workflowId,
        report.version,
        plan.name,
        report.sessionId,
        report.start,
        null,
        report.status,
        report.kind,
      )
      audit(db, user.id, saved ? 'workflow.approved' : 'scan.approved', site.orgId, site.id)
    })
    const control = new AbortController()
    active.set(site.id, { id, control })
    function persist(image?: { index: number; bytes: Buffer }) {
      if (!db.isOpen) return control.abort()
      atomic(db, () => {
        const { status, finish, error, pages, issues, results } = report
        const row = db
          .prepare('UPDATE automation_runs SET status=?,finish=?,details=? WHERE siteId=? AND id=?')
          .run(status, finish, JSON.stringify({ error, pages, issues }), site.id, id)
        if (!row.changes) return control.abort()
        results.forEach((r, i) => putResult.run(site.id, id, i, JSON.stringify(r)))
        if (image)
          db.prepare('UPDATE automation_results SET image=? WHERE siteId=? AND runId=? AND position=?').run(
            image.bytes,
            site.id,
            id,
            image.index,
          )
      })
    }
    void execute(site, plan, report, values, persist, control.signal)
      .catch(() => {
        control.abort()
        console.warn('Browser test aborted after a storage failure.')
      })
      .finally(() => active.delete(site.id))
    res.status(202).json({ id })
  })
}
