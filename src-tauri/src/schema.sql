CREATE TABLE IF NOT EXISTS entities (
  key TEXT PRIMARY KEY, body TEXT NOT NULL CHECK(json_valid(body)),
  CHECK (key IN ('works/'||json_extract(body,'$.id'),'marks/'||json_extract(body,'$.id'),
                 'devices/'||json_extract(body,'$.id'),'sites/'||json_extract(body,'$.id'),'captures/'||json_extract(body,'$.id'),'plans/queue'))
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS local (key TEXT PRIMARY KEY, body TEXT NOT NULL CHECK(json_valid(body))) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS imports (
  source_hash TEXT PRIMARY KEY, imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  work_count INTEGER NOT NULL, photo_count INTEGER NOT NULL
);
-- The portable snapshot tool also creates these views with Python SQLite (including 3.37).
CREATE VIEW IF NOT EXISTS works AS
 SELECT substr(key,7) id, json_extract(body,'$.name') name,json_extract(body,'$.kind') coverage,json_extract(body,'$.seconds') frame_seconds,
 json_extract(body,'$.order') position,body,coalesce(json_extract(body,'$.subjectType'),'deepSky') subject_type,
 json_extract(body,'$.observedAt') observed_at FROM entities WHERE key LIKE 'works/%';
CREATE VIEW IF NOT EXISTS observations AS
 SELECT w.id work_id, t.key slot, json_extract(t.value,'$[6]') target,
 json_extract(t.value,'$[0]')||'+08:00' start_iso,json_extract(t.value,'$[1]')||'+08:00' end_iso,
 json_extract(t.value,'$[2]') selected,json_extract(t.value,'$[3]') received,json_extract(t.value,'$[4]') filter,json_extract(t.value,'$[5]') exposure_s,json_extract(t.value,'$[7]') timing_source
 FROM works w,json_each(w.body,'$.times') t;
CREATE VIEW IF NOT EXISTS images AS
 WITH versions AS (SELECT id work_id,id,0 ordinal,body item,subject_type FROM works UNION ALL
 SELECT w.id,json_extract(v.value,'$.src'),v.key+1,v.value,w.subject_type FROM works w,json_each(w.body,'$.variants') v)
 SELECT work_id,id,ordinal,coalesce(json_extract(item,'$.label'),'主图') label,
 coalesce(json_extract(item,'$.role'),CASE ordinal WHEN 0 THEN 'featured' ELSE 'variant' END) image_role,
 json_extract(item,'$.group') image_group,coalesce(json_extract(item,'$.mainTargets'),json_extract(item,'$.targets')) targets_json,
 json_extract(item,'$.path') path,substr(json_extract(item,'$.path'),8,64) sha256,json_extract(item,'$.bytes') bytes,
 json_extract(item,'$.size[0]') width,json_extract(item,'$.size[1]') height,json_extract(item,'$.solution') solution,
 json_extract(item,'$.sky[0]') ra_deg,json_extract(item,'$.sky[1]') dec_deg,json_extract(item,'$.matrix') matrix_json,
 json_extract(item,'$.n') matched_stars,json_extract(item,'$.rms') rms_px,json_extract(item,'$.kind') coverage,
 coalesce(json_extract(item,'$.frames'),(SELECT sum(selected) FROM observations WHERE observations.work_id=versions.work_id)) frame_count,
 subject_type,
 json_extract(item,'$.orientation') orientation,json_extract(item,'$.color') color,json_extract(item,'$.imagingMethod') imaging_method,
 json_extract(item,'$.selections') selections_json
 FROM versions;
CREATE VIEW IF NOT EXISTS video_works AS
 SELECT w.id work_id,w.subject_type,t.key slot,json_extract(t.value,'$.recordingId') recording_id,t.value session_json
 FROM works w,json_each(w.body,'$.videoSessions') t;
-- The shared validator requires identical metadata for every use of a recording.
CREATE VIEW IF NOT EXISTS video_sessions AS
 SELECT recording_id,subject_type,json_extract(session_json,'$.start') start_iso,json_extract(session_json,'$.end') end_iso,
 json_extract(session_json,'$.durationSeconds') duration_s,json_extract(session_json,'$.frameIntervalUs') frame_interval_us,
 json_extract(session_json,'$.totalFrames') total_frames,json_extract(session_json,'$.qualifiedFrames') qualified_frames,
 json_extract(session_json,'$.exposureSeconds') frame_exposure_s,json_extract(session_json,'$.filter') filter,
 json_extract(session_json,'$.format') format,json_extract(session_json,'$.frameSize') frame_size_json
 FROM video_works GROUP BY recording_id;
CREATE VIEW IF NOT EXISTS video_selections AS
 SELECT i.work_id,i.id image_id,json_extract(s.value,'$.recordingId') recording_id,
 json_extract(s.value,'$.globalFrames') global_frames,json_extract(s.value,'$.regions') regions,
 json_extract(s.value,'$.framesPerRegion') frames_per_region,json_extract(s.value,'$.unionFrames') union_frames
 FROM images i,json_each(i.selections_json) s;
CREATE VIEW IF NOT EXISTS patches AS
 SELECT w.id work_id,json_extract(p.value,'$.id') patch,json_extract(p.value,'$.name') name,json_extract(p.value,'$.ra') ra_deg,
 json_extract(p.value,'$.dec') dec_deg,json_extract(p.value,'$.goal') goal_s,json_extract(p.value,'$.baseline') baseline_frames
 FROM works w,json_each(w.body,'$.patches') p;
CREATE VIEW IF NOT EXISTS capture_details AS
 WITH sessions AS (
 SELECT o.*,'deepSky' subject_type,NULL recording_id FROM observations o
 UNION ALL
 SELECT work_id,slot,w.subject_type,start_iso,end_iso,NULL,NULL,filter,NULL,NULL,w.subject_type,w.recording_id
 FROM video_works w JOIN video_sessions v USING(recording_id))
 SELECT o.work_id,o.slot,o.target,o.start_iso,o.end_iso,o.selected,o.received,o.filter,o.exposure_s,o.timing_source,
 json_extract(c.body,'$.id') capture_id, json_extract(c.body,'$.deviceId') device_id, json_extract(d.body,'$.name') device_name,
 json_extract(c.body,'$.siteId') site_id, json_extract(s.body,'$.name') site_name,
 json_extract(c.body,'$.ambientC') ambient_c, json_extract(c.body,'$.sensorC') sensor_c, json_extract(c.body,'$.humidity') humidity,
 json_extract(c.body,'$.gain') gain, json_extract(c.body,'$.note') note, o.subject_type,o.recording_id,json_extract(c.body,'$.mountMode') mount_mode,
 CASE json_extract(c.body,'$.mountMode') WHEN 'altaz' THEN '经纬仪' WHEN 'equatorial' THEN '赤道仪' END mount_name,
 json_extract(d.body,'$.supportedMountModes') supported_mount_modes_json
 FROM sessions o LEFT JOIN entities c ON c.key LIKE 'captures/%'
 AND (json_extract(c.body,'$.recordingId')=o.recording_id OR
 (json_extract(c.body,'$.workId')=o.work_id AND (json_extract(c.body,'$.start'))||'+08:00'=o.start_iso AND json_extract(c.body,'$.target')=o.target))
 LEFT JOIN entities d ON d.key='devices/'||(json_extract(c.body,'$.deviceId'))
 LEFT JOIN entities s ON s.key='sites/'||(json_extract(c.body,'$.siteId'));
PRAGMA user_version=4;
