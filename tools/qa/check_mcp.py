"""Exercise the real stdio executable. Uses only isolated local copies for writes."""
import base64
from contextlib import closing
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

def session(exe,env):
    return subprocess.Popen([exe],stdin=subprocess.PIPE,stdout=subprocess.PIPE,env=env,
                            encoding='utf8',errors='strict')

def request(proc,method,params=None):
    proc.stdin.write(json.dumps(dict(jsonrpc="2.0",id=1,method=method,params=params or {}))+"\n")
    proc.stdin.flush()
    val=json.loads(proc.stdout.readline())
    assert val["id"]==1
    return val

def call(proc,name,**arguments):
    return request(proc,'tools/call',dict(name=name,arguments=arguments))['result']

def done(proc):
    proc.stdin.close()
    assert proc.wait(timeout=5)==0

def check_capture_writes(proc, c):
    def flag(k, value):
        c.execute('INSERT OR REPLACE INTO local VALUES(?,?)', (k, json.dumps(value)))
        c.commit()
    flag('mcp', True)
    flag('mcpWrite', False)
    original = list(c.execute("SELECT key,body FROM entities WHERE key LIKE 'works/%' ORDER BY key"))
    before = call(proc,'list_observations',target='M42')['structuredContent']['items']
    assert len({r['observationId'] for r in before}) == len(before) == 3
    ident = before[0]['observationId']
    def patch(**fields):
        return call(proc,'update_observation',id=ident,changes=fields)
    assert patch(gain=20)['isError']
    assert call(proc,'save_device',id='qa',changes={'name':'Test'})['isError']
    flag('mcpWrite', True)
    assert call(proc,'save_device',id='qa',changes={'name':'Test','description':'one\\ntwo','apertureMm':50})['structuredContent']['active']
    assert call(proc,'save_device',id='qa',changes={'sensor':'test sensor'})['structuredContent']['description']=='one\\ntwo'
    assert any(d['id']=='qa' for d in call(proc,'list_devices')['structuredContent']['items'])
    ok=patch(deviceId='qa',ambientC=-4.25,sensorC=0,humidity=65,gain=100,note='test')['structuredContent']
    assert ok['ambientC']==-4.25 and ok['sensorC']==0
    assert patch(humidity=None)['structuredContent']['ambientC']==-4.25
    assert call(proc,'list_observations',deviceId='qa')['structuredContent']['total']==1
    for bad in [{'deviceId':'missing'},{'humidity':101},{'gain':-1},{'sensorC':-274},{'ambientC':'hot'},
                {'path':'a.png'},{'id':'other'},{'seconds':2},{'mcpWrite':True},{'note':'a'*3001},{}]:
        assert patch(**bad)['isError'],bad
    assert call(proc,'save_device',id='qa',changes={'active':False})['isError']
    assert call(proc,'update_observation',id='missing',changes={'gain':3})['isError']
    after = call(proc,'list_observations',target='M42')['structuredContent']['items']
    assert 'humidity' not in after[0]['capture'] and after[0]['capture']['gain']==100
    assert after[1:]==before[1:]
    assert list(c.execute("SELECT key,body FROM entities WHERE key LIKE 'works/%' ORDER BY key"))==original
    assert c.execute("SELECT ambient_c,device_name FROM capture_details WHERE capture_id=?",(ident,)).fetchone()==(-4.25,'Test')
    flag('mcp', False)
    assert patch(note='blocked')['isError']
    assert call(proc,'list_devices')['isError']
    flag('mcp', True)
    flag('mcpWrite', False)
    assert patch(note='blocked')['isError']
    print('Capture writes, readback, nulls, isolation, validation and permission changes OK')

def main():
    kit=Path(sys.argv[1]).resolve()
    src=Path(sys.argv[2]).resolve()
    exe=kit/'astrolab-mcp.exe'
    env=dict(os.environ,ASTROLAB_DATA_DIR=str(kit/'data'))
    proc=session(exe,env)
    assert request(proc,'initialize',{'protocolVersion':'2025-11-25'})['result']['serverInfo']['name']=='astrolab'
    assert request(proc,'server/discover')['result']['resultType']=='complete'
    tools=request(proc,'tools/list')['result']['tools']
    assert len(tools)==11
    assert {t['name'] for t in tools if not t['annotations']['readOnlyHint']} == {'save_device', 'save_site', 'update_observation'}
    assert any(t['name']=='list_devices' for t in tools)
    assert request(proc,'tools/call',{'name':'submit_generation_batch'})['error']['code']==-32602
    stats=call(proc,'library_stats')['structuredContent']
    original=json.loads((src/'WORKS.js').read_text(encoding='utf8').split('=',1)[1].strip().rstrip(';'))
    counts=[sum(bool(i.get('depth')) for i in [w,*w.get('variants',[])]) for w in original]
    assert stats==dict(frames=3910,gridWorks=sum(bool(n) for n in counts),gridImages=sum(counts),
                       images=21,patches=4,seconds=39100,sessions=26,works=16)
    assert call(proc,'search_works',query='猎户座')['structuredContent']['items'][0]['id']=='M42'
    m42=call(proc,'get_work',id='M 42')['structuredContent']
    assert m42['totalExposureS']==3910 and len(m42['work']['variants'])==2
    assert call(proc,'get_work',id='NGC 7635')['structuredContent']['work']['id']=='M52'
    assert call(proc,'list_observations',year=2026)['structuredContent']['total']==7
    assert call(proc,'list_observations',target='NGC 7635')['structuredContent']['items'][0]['selected']==111
    assert call(proc,'get_thumbnail',id='M42')['isError']
    plans=call(proc,'list_plans')['structuredContent']
    assert len(plans['suggested'][0]['patches'])==4
    assert not any(k in json.dumps(m42).lower() for k in ['"lat"','"lon"','"token"','"depth"'])
    done(proc)
    print('MCP OK',stats,'queue',[(q['key'],q['goal']) for q in plans['queue']])
    with closing(sqlite3.connect((kit/'data/astrolab.sqlite3').as_uri()+'?mode=ro',uri=True)) as c:
        assert c.execute('SELECT count(*) FROM observations').fetchone()==(26,)
        rows=list(c.execute('SELECT id, path, sha256 FROM images'))
        assert len(rows)==len(list((src/'images').glob('*.png')))==21
        for id_,rel,digest in rows:
            raw=(src/'images'/(id_+'.png')).read_bytes()
            assert hashlib.sha256(raw).hexdigest()==digest and (kit/'data'/rel).read_bytes()==raw
        for w in original:
            actual=json.loads(c.execute('SELECT body FROM works WHERE id=?',[w['id']]).fetchone()[0])
            for k,v in w.items():
                if k=='times':assert [t[:5] for t in actual[k]]==v
                elif k=='variants':
                    for a,b in zip(v,actual[k],strict=True):
                        assert all(b[key]==x for key,x in a.items())
                else: assert actual[k]==v
    print('21 PNGs, all source metadata and depth arrays identical')
    (Path(__file__).resolve().parents[2]/'.build').mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='qa-',dir=Path(__file__).resolve().parents[2]/'.build') as temp:
        root=Path(temp)
        env['ASTROLAB_DATA_DIR']=temp
        (root/'assets').mkdir()
        with closing(sqlite3.connect(root/'astrolab.sqlite3')) as c:
            with closing(sqlite3.connect((kit/'data/astrolab.sqlite3').as_uri()+'?mode=ro',uri=True)) as source:
                source.backup(c)
            # The isolated thumbnail test needs just the verified M42 photo.
            rel = 'assets/' + hashlib.sha256((src/'images/M42.png').read_bytes()).hexdigest() + '.png'
            shutil.copyfile(kit/'data'/rel,root/rel)
            c.execute("INSERT OR REPLACE INTO local VALUES('thumbnails','true')")
            c.commit()
            proc=session(exe,env)
            check_capture_writes(proc,c)
            image=call(proc,'get_thumbnail',id='M42')['content'][1]
            b=base64.b64decode(image['data'])
            assert b[:4]==b'\x89PNG' and max(int.from_bytes(b[i:i+4],'big') for i in (16,20))==384
            c.execute("INSERT OR REPLACE INTO local VALUES('mcp','false')")
            c.commit()
            assert call(proc,'library_stats')['isError']
            done(proc)
        print('Thumbnail opt-in and read gate OK')

if __name__=="__main__":
    main()
