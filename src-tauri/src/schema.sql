CREATE TABLE IF NOT EXISTS entities (
  key TEXT PRIMARY KEY, body TEXT NOT NULL CHECK(json_valid(body)),
  CHECK (key IN ('works/'||json_extract(body,'$.id'),'marks/'||json_extract(body,'$.id'),'plans/queue'))
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS local (key TEXT PRIMARY KEY, body TEXT NOT NULL CHECK(json_valid(body))) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS imports (
  source_hash TEXT PRIMARY KEY, imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  work_count INTEGER NOT NULL, photo_count INTEGER NOT NULL
);
CREATE VIEW IF NOT EXISTS works AS
 SELECT substr(key,7) id, body->>'$.name' name,body->>'$.kind' coverage,body->>'$.seconds' frame_seconds,
 body->>'$.order' position,body FROM entities WHERE key LIKE 'works/%';
CREATE VIEW IF NOT EXISTS observations AS
 SELECT w.id work_id, t.key slot, t.value->>6 target,
 t.value->>0||'+08:00' start_iso,t.value->>1||'+08:00' end_iso,
 t.value->>2 selected,t.value->>3 received,t.value->>4 filter,t.value->>5 exposure_s,t.value->>7 timing_source
 FROM works w,json_each(w.body,'$.times') t;
CREATE VIEW IF NOT EXISTS images AS
 WITH versions AS (SELECT id work_id,id,0 ordinal,body item FROM works UNION ALL
 SELECT w.id,v.value->>'$.src',v.key+1,v.value FROM works w,json_each(w.body,'$.variants') v)
 SELECT work_id,id,ordinal,coalesce(item->>'$.label','主图') label,
 item->>'$.path' path,substr(item->>'$.path',8,64) sha256,item->>'$.bytes' bytes,
 item->>'$.size[0]' width,item->>'$.size[1]' height,item->>'$.solution' solution,
 item->>'$.sky[0]' ra_deg,item->>'$.sky[1]' dec_deg,item->>'$.matrix' matrix_json,
 item->>'$.n' matched_stars,item->>'$.rms' rms_px,item->>'$.kind' coverage,
 coalesce(item->>'$.frames',(SELECT sum(selected) FROM observations WHERE observations.work_id=versions.work_id)) frame_count
 FROM versions;
CREATE VIEW IF NOT EXISTS patches AS
 SELECT w.id work_id,p.value->>'$.id' patch,p.value->>'$.name' name,p.value->>'$.ra' ra_deg,
 p.value->>'$.dec' dec_deg,p.value->>'$.goal' goal_s,p.value->>'$.baseline' baseline_frames
 FROM works w,json_each(w.body,'$.patches') p;
PRAGMA user_version=1;
