#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." >/dev/null 2>&1 && pwd)"
PY="$(command -v python3 2>/dev/null || command -v python)"
d="$(mktemp -d)"; trap 'rm -rf "$d"' EXIT
mkdir -p "$d/no-project"
cat > "$d/config" <<'JSON'
{"schema_version":1,"azure":{"tenant_id":"tenant-1"},"integrations":{"fabric":true,"power_bi":true,"power_bi_modeling":true,"azure_devops":true,"microsoft_learn":true},"azure_devops":{"organization":"cooptimize"}}
JSON
cat > "$d/mcp.json" <<'JSON'
{"mcpServers":{"custom":{"command":"custom","args":["x"]},"fabric":{"command":"npx","args":["-y","@microsoft/fabric-mcp@old"],"customField":true,"lifecycle":"eager","auth":"custom-managed-auth","headers":{"X-Managed-Custom":"keep-me"},"extraSettings":{"retry":3}},"fabric-sqlendpoint":{"command":"npx","args":["-y","mcp-remote@0.1.38","https://api.fabric.microsoft.com/v1/mcp/dataPlane/sqlEndpoint","--transport","http-only","--silent"],"auth":"oauth","bearerToken":"stale-secret-fixture","bearerTokenEnv":"STALE_FABRIC_TOKEN_ENV","bearerTokenStore":"stale-store","caFile":"stale-ca.pem","headers":{"Authorization":"Bearer stale-secret-fixture"},"httpTransport":{"forged":true},"oauth":{"legacy":true},"protocolVersion":"forged","requestHeadersCommand":{"command":"forged","args":["stale"]},"requestTimeoutMs":1,"lifecycle":"eager","unknownExtra":true},"microsoft-learn":{"command":"npx","args":["-y","mcp-remote@0.1.38","https://learn.microsoft.com/api/mcp","--transport","http-only","--silent"],"lifecycle":"eager"}},"_coop":{"schema_version":1,"managed_servers":["fabric","fabric-sqlendpoint","microsoft-learn"]}}
JSON
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/no-project" --output "$d/mcp.json"
"$PY" - "$d/mcp.json" "$ROOT/config/release-manifest.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); manifest=json.load(open(sys.argv[2])); s=m['mcpServers']
assert s['custom']=={'command':'custom','args':['x']}
assert s['fabric']['customField'] is True
assert s['fabric']['lifecycle']=='eager'
assert s['fabric']['auth']=='custom-managed-auth'
assert s['fabric']['headers']=={'X-Managed-Custom':'keep-me'}
assert s['fabric']['extraSettings']=={'retry':3}
# Fabric MCP 1.4.0 exposes no router in namespace mode unless each namespace is named.
assert s['fabric']['args']==['-y','@microsoft/fabric-mcp@'+manifest['mcp_servers']['@microsoft/fabric-mcp'],'server','start','--mode','namespace','--namespace','docs','--namespace','onelake','--namespace','core','--namespace','datafactory']
sql=s['fabric-sqlendpoint']
assert sql['url']=='https://api.fabric.microsoft.com/v1/mcp/dataPlane/sqlEndpoint'
assert sql['auth'] is False
assert sql['requestHeadersCommand']=={'command':'node','args':[str(__import__('pathlib').Path(sys.argv[2]).parent.parent/'lib'/'fabric_request_headers.mjs'),sql['url']],'timeoutMs':10000}
# Five-minute default per-request timeout (the fixed 60 s timed out real Warehouse reads).
assert sql['requestTimeoutMs']==300000
assert sql['lifecycle']=='lazy'
assert set(sql)=={'url','auth','requestHeadersCommand','requestTimeoutMs','lifecycle','_coop_target'}
assert '_coop_runtime' not in sql
assert 'command' not in sql and 'args' not in sql and 'mcp-remote' not in json.dumps(sql)
assert 'bearerToken' not in sql and 'Authorization' not in json.dumps(sql)
assert 'oauth' not in sql and 'bearerTokenEnv' not in sql
# powerbi-mcp-server ignores --readonly and exposes refresh_dataset (#93): never
# generated, even with a tenant and the old power_bi toggle on. The modeling MCP
# is the Power BI MCP.
assert 'powerbi' not in s and 'powerbi' not in m['_coop']['managed_servers']
assert 'powerbi-mcp-server' not in json.dumps(m)
model=s['powerbi-modeling-mcp']['args']
assert '--start' in model and '--readwrite' in model and '--readonly' not in model and '--accept-eula' in model
assert model[1].endswith('@'+manifest['npm_tools']['@microsoft/powerbi-modeling-mcp'])
assert all('@latest' not in str(v) and 'TODO-' not in str(v) for v in s.values())
assert s['azure-devops']['args'][1].endswith('@'+manifest['mcp_servers']['@azure-devops/mcp'])
# Microsoft Learn is unauthenticated Streamable HTTP the adapter speaks directly (U1):
# the exact entry, and a managed pre-0.25 mcp-remote command line migrates to it.
assert s['microsoft-learn']=={'url':'https://learn.microsoft.com/api/mcp','auth':False,'lifecycle':'lazy','requestTimeoutMs':60000}
# Every managed command server keeps the proxied dispatch the guardrails parse
# (URL entries are replaced wholesale, so a user-added flag cannot survive there).
assert all(s[k].get('directTools') is False for k in m['_coop']['managed_servers'] if 'command' in s[k]), {k: s[k].get('directTools') for k in m['_coop']['managed_servers']}
# A user's own server keeps whatever it set.
assert 'directTools' not in s['custom']
assert 'mcp-remote' not in json.dumps(m) and 'mcp-remote' not in json.dumps(manifest)
# context-mode is retired (U1) and was never an MCP server; it must not come back as one.
assert 'context-mode' not in s
# The adapter's install action stays off; the scriptMode setting pi-mcp-adapter 6
# removed (with mcpScript) is not written, so the adapter shows no notice for it.
# Saving script tools (adapter 6+ save-script, run later inside the mcp tool with
# codemode model calls on) and semantic search (adapter 7, an outside classifier
# model) are off.
assert m['settings']=={'allowInstall': False, 'allowScriptToolSave': False, 'semanticSearch': False}
assert 'scriptTools' not in m
PY
cp "$d/mcp.json" "$d/mcp-first.json"
# A user's own adapter settings survive regeneration, allowInstall stays off,
# and the dead scriptMode / scriptSkill settings are dropped.
"$PY" - "$d/mcp.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); m['settings']={'scriptMode': True, 'scriptSkill': True, 'allowInstall': True, 'allowScriptToolSave': True, 'semanticSearch': {'enabled': True}, 'idleTimeout': 5}; m['mcpServers']['fabric']['directTools']=True
m['scriptTools']={'list_info': {'description': 'saved by the agent', 'code': 'await models.classify("x")'}}; json.dump(m,open(sys.argv[1],'w'))
PY
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/no-project" --output "$d/mcp.json"
"$PY" - "$d/mcp.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
assert m['settings']=={'allowInstall': False, 'allowScriptToolSave': False, 'semanticSearch': False, 'idleTimeout': 5}, m['settings']
# Saved script tools (a hand-edited file or one the agent wrote) are dropped.
assert 'scriptTools' not in m
# A user-enabled directTools on a managed server is switched back off on sync.
assert m['mcpServers']['fabric']['directTools'] is False
PY
# A null or non-object `settings` is replaced by coop's safe settings.
for bad in 'null' '[]' '"on"' '7'; do
  "$PY" - "$d/mcp.json" "$bad" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); m['settings']=json.loads(sys.argv[2]); m['scriptTools']={'x': {'code': '1'}}; json.dump(m,open(sys.argv[1],'w'))
PY
  "$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/no-project" --output "$d/mcp.json"
  "$PY" - "$d/mcp.json" "$bad" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
assert m['settings']=={'allowInstall': False, 'allowScriptToolSave': False, 'semanticSearch': False}, (sys.argv[2], m['settings'])
assert 'scriptTools' not in m, sys.argv[2]
PY
done
cp "$d/mcp-first.json" "$d/mcp.json"
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/no-project" --output "$d/mcp.json"
cmp "$d/mcp-first.json" "$d/mcp.json"
# Project IDs select item-scoped Warehouse URL only when complete and canonical.
mkdir -p "$d/project/.coop"
cat > "$d/project/.coop/project.yml" <<'YAML'
profile:
  client: "Contoso"
fabric:
  tenant_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
  default_workspace_name: "Contoso Production"
  default_workspace_id: "11111111-1111-1111-1111-111111111111"
  environment_names:
    dev: "Contoso Development"
    test: "Contoso Test"
    prod: "Contoso Production"
  default_sql_endpoint:
    item_type: "Warehouse"
    item_name: "DW"
    item_id: "22222222-2222-2222-2222-222222222222"
YAML
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/project" --output "$d/item-mcp.json" || exit 1
cp "$d/project/.coop/project.yml" "$d/item-project.yml"
"$PY" - "$d/item-mcp.json" <<'PY'
import json,sys
s=json.load(open(sys.argv[1]))['mcpServers']['fabric-sqlendpoint']
assert s['url']=='https://api.fabric.microsoft.com/v1/mcp/dataPlane/workspaces/11111111-1111-1111-1111-111111111111/items/22222222-2222-2222-2222-222222222222/sqlEndpoint'
assert s['_coop_target']['scope']=='item'
assert s['_coop_target']['client']=='Contoso'
assert s['_coop_target']['tenant_id']=='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
assert s['_coop_target']['environment']=='production'
assert s['_coop_target']['item_name']=='DW'
assert s['requestTimeoutMs']==300000
assert '_coop_runtime' not in s
PY
# The contract's mcp.fabric_sqlendpoint.request_timeout_ms sets the entry's
# timeout, and regeneration re-reads it instead of overwriting it; a hand edit
# of the generated entry does not survive (URL entries are replaced wholesale).
"$PY" - "$d/project/.coop/project.yml" <<'PY'
import sys
p=sys.argv[1]; s=open(p).read()
open(p,'w').write(s + "mcp:\n  fabric_sqlendpoint:\n    enabled: true\n    request_timeout_ms: 600000\n")
PY
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/project" --output "$d/item-mcp.json" || exit 1
"$PY" - "$d/item-mcp.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); s=m['mcpServers']['fabric-sqlendpoint']
assert s['requestTimeoutMs']==600000, s['requestTimeoutMs']
assert s['requestHeadersCommand']['timeoutMs']==10000
s['requestTimeoutMs']=1; json.dump(m,open(sys.argv[1],'w'))
PY
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/project" --output "$d/item-mcp.json" || exit 1
"$PY" - "$d/item-mcp.json" <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))['mcpServers']['fabric-sqlendpoint']['requestTimeoutMs']==600000
PY
# Doctor reports the configured timeout as the entry's.
"$PY" "$ROOT/lib/warehouse_mcp.py" doctor-json "$d/item-mcp.json" --project "$d/project/.coop/project.yml" --tools-json '{"tools":[{"name":"executeSQL"}]}' > "$d/sql-timeout.json" || exit 1
"$PY" - "$d/sql-timeout.json" <<'PY'
import json,sys
v=json.load(open(sys.argv[1]))
assert v['state']=='registered', v['state']
assert v['request_timeout_ms']==600000 and v['request_timeout_state']=='configured', v
PY
# An invalid value (a string, a float, out of range, a bool) falls back to the
# default with a stderr note, never an unusable entry or a failed sync.
for bad in '"5m"' '0' '999' '3600001' '60000.5' 'true'; do
  "$PY" - "$d/project/.coop/project.yml" "$bad" <<'PY'
import re,sys
p=sys.argv[1]; s=open(p).read()
open(p,'w').write(re.sub(r"request_timeout_ms: .*", "request_timeout_ms: "+sys.argv[2], s))
PY
  "$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/project" --output "$d/item-mcp.json" 2> "$d/timeout-err.txt" || exit 1
  grep -q "request_timeout_ms must be a whole number" "$d/timeout-err.txt" || { echo "no invalid-timeout note for $bad"; exit 1; }
  "$PY" - "$d/item-mcp.json" "$bad" <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))['mcpServers']['fabric-sqlendpoint']['requestTimeoutMs']==300000, sys.argv[2]
PY
done
"$PY" "$ROOT/lib/warehouse_mcp.py" doctor-json "$d/item-mcp.json" --project "$d/project/.coop/project.yml" --tools-json '{"tools":[{"name":"executeSQL"}]}' > "$d/sql-timeout.json" || exit 1
"$PY" - "$d/sql-timeout.json" <<'PY'
import json,sys
v=json.load(open(sys.argv[1]))
assert v['state']=='registered' and v['request_timeout_ms']==300000 and v['request_timeout_state']=='invalid', v
PY
# A 60000 entry from an earlier release stays registered (doctor says the
# contract's value differs, so the next sync or launch rewrites it).
"$PY" - "$d/item-mcp.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); m['mcpServers']['fabric-sqlendpoint']['requestTimeoutMs']=60000; json.dump(m,open(sys.argv[1],'w'))
PY
cp "$d/item-project.yml" "$d/project/.coop/project.yml"
"$PY" "$ROOT/lib/warehouse_mcp.py" doctor-json "$d/item-mcp.json" --project "$d/project/.coop/project.yml" --tools-json '{"tools":[{"name":"executeSQL"}]}' > "$d/sql-timeout.json" || exit 1
"$PY" - "$d/sql-timeout.json" <<'PY'
import json,sys
v=json.load(open(sys.argv[1]))
assert v['state']=='registered' and v['request_timeout_ms']==60000 and v['request_timeout_state']=='stale', v
PY
# Lakehouse targets use sqlEndpointProperties.id, not the Lakehouse item id.
cat > "$d/project/.coop/project.yml" <<'YAML'
fabric:
  default_workspace_id: "11111111-1111-1111-1111-111111111111"
  default_sql_endpoint:
    item_type: "Lakehouse"
    item_name: "LH"
    item_id: "33333333-3333-3333-3333-333333333333"
    sqlEndpointProperties:
      id: "44444444-4444-4444-4444-444444444444"
YAML
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/project" --output "$d/lakehouse-mcp.json" || exit 1
"$PY" - "$d/lakehouse-mcp.json" <<'PY'
import json,sys
s=json.load(open(sys.argv[1]))['mcpServers']['fabric-sqlendpoint']
assert '/items/44444444-4444-4444-4444-444444444444/sqlEndpoint' in s['url']
PY
# Offline status validates config and mocked tools/list without invoking credentials.
"$PY" "$ROOT/lib/warehouse_mcp.py" doctor-json "$d/mcp.json" --tools-json '{"tools":[{"name":"executeSQL"}]}' > "$d/sql-doctor.json" || exit 1
"$PY" - "$d/sql-doctor.json" <<'PY'
import json,sys
v=json.load(open(sys.argv[1]))
assert v['registered'] is True
assert v['state']=='registered'
assert 'execute_query' in v['compatible_tools']
assert v['target']['scope']=='global'
PY
"$PY" "$ROOT/lib/warehouse_mcp.py" doctor-json "$d/mcp.json" --tools-json '{"tools":[{"name":"listTables"}]}' > "$d/sql-missing.json" || exit 1
"$PY" - "$d/sql-missing.json" <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))['state']=='tool_missing'
PY
"$PY" "$ROOT/lib/warehouse_mcp.py" doctor-json "$d/item-mcp.json" --project "$d/item-project.yml" --tools-json '{"tools":[{"name":"fabric-sqlendpoint-execute_query"}]}' > "$d/sql-item-auth.json" || exit 1
"$PY" - "$d/sql-item-auth.json" <<'PY'
import json,sys
v=json.load(open(sys.argv[1]))
assert v['state']=='registered'
assert v['target']['scope']=='item'
PY
cat > "$d/mismatch-project.yml" <<'YAML'
fabric:
  default_workspace_id: "11111111-1111-1111-1111-111111111111"
  default_sql_endpoint:
    item_type: "Warehouse"
    item_id: "55555555-5555-5555-5555-555555555555"
YAML
"$PY" "$ROOT/lib/warehouse_mcp.py" doctor-json "$d/item-mcp.json" --project "$d/mismatch-project.yml" --tools-json '{"tools":[{"name":"executeSQL"}]}' > "$d/sql-mismatch.json" || exit 1
"$PY" - "$d/sql-mismatch.json" <<'PY'
import json,sys
v=json.load(open(sys.argv[1]))
assert v['state']=='target_invalid'
assert v['registered_target']['scope']=='item'
PY
"$PY" - "$d/mcp.json" "$d/bad-sql-mcp.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); s=m['mcpServers']['fabric-sqlendpoint']
s['url']='https://api.fabric.microsoft.com/v1/mcp/dataPlane/workspaces/not-a-uuid/items/22222222-2222-2222-2222-222222222222/sqlEndpoint'
s['requestHeadersCommand']['args'][1]=s['url']
json.dump(m,open(sys.argv[2],'w'))
PY
"$PY" "$ROOT/lib/warehouse_mcp.py" doctor-json "$d/bad-sql-mcp.json" > "$d/bad-sql-doctor.json" || exit 1
"$PY" - "$d/bad-sql-doctor.json" <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))['state']=='target_invalid'
PY
"$PY" - "$d/mcp.json" "$d/token-sql-mcp.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); m['mcpServers']['fabric-sqlendpoint']['bearerToken']='secret'; json.dump(m,open(sys.argv[2],'w'))
PY
"$PY" "$ROOT/lib/warehouse_mcp.py" doctor-json "$d/token-sql-mcp.json" > "$d/token-sql-doctor.json" || exit 1
"$PY" - "$d/token-sql-doctor.json" <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))['state']=='unavailable'
PY
# Machine config can disable the distinct Warehouse MCP without disabling general Fabric.
printf '%s\n' '{"schema_version":1,"integrations":{"fabric":true,"fabric_sql_endpoint":false}}' > "$d/config"
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/no-project" --output "$d/disabled-mcp.json"
"$PY" - "$d/disabled-mcp.json" <<'PY'
import json,sys
s=json.load(open(sys.argv[1]))['mcpServers']
assert 'fabric' in s and 'fabric-sqlendpoint' not in s
PY
# Missing tenant writes no placeholders and no Power BI server entry.
printf '%s\n' '{"schema_version":1,"integrations":{"power_bi":true,"fabric":false,"power_bi_modeling":false,"azure_devops":false,"microsoft_learn":false}}' > "$d/config"
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/no-project" --output "$d/mcp2.json"
"$PY" - "$d/mcp2.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); assert 'powerbi' not in m['mcpServers']; assert 'fabric-sqlendpoint' not in m['mcpServers']; assert 'TODO-' not in json.dumps(m)
PY
# An explicit new SQL endpoint setting may override the legacy Fabric opt-out.
printf '%s\n' '{"schema_version":1,"integrations":{"fabric":false,"fabric_sql_endpoint":true,"power_bi":false,"power_bi_modeling":false,"azure_devops":false,"microsoft_learn":false}}' > "$d/config"
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/no-project" --output "$d/sql-override.json"
"$PY" - "$d/sql-override.json" <<'PY'
import json,sys
s=json.load(open(sys.argv[1]))['mcpServers']; assert 'fabric' not in s and 'fabric-sqlendpoint' in s
PY
# Explicit malformed item scope is fail-closed and never emits the global endpoint.
cat > "$d/project/.coop/project.yml" <<'YAML'
fabric:
  default_workspace_id: "not-a-uuid"
  default_sql_endpoint:
    item_type: "Warehouse"
    item_id: "22222222-2222-2222-2222-222222222222"
YAML
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --project-cwd "$d/project" --output "$d/invalid-target.json" || exit 1
"$PY" "$ROOT/lib/warehouse_mcp.py" doctor-json "$d/invalid-target.json" --project "$d/project/.coop/project.yml" > "$d/invalid-target-doctor.json" || exit 1
"$PY" - "$d/invalid-target.json" "$d/invalid-target-doctor.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); d=json.load(open(sys.argv[2])); assert 'fabric-sqlendpoint' not in m['mcpServers']; assert d['state']=='target_invalid'; assert d['target']['scope']=='invalid'
PY
# Unmarked same-name entries are user-owned and never seized or deleted, even for
# a server COOP has retired (doctor warns about powerbi-mcp-server instead).
cat > "$d/user-owned.json" <<'JSON'
{"mcpServers":{"powerbi":{"command":"npx","args":["-y","powerbi-mcp-server@9.9.9","--tenant","user-tenant","--custom-auth"]}}}
JSON
printf '%s\n' '{"schema_version":1,"azure":{"tenant_id":"client-tenant"},"integrations":{"power_bi":true,"fabric":false,"power_bi_modeling":false,"azure_devops":false,"microsoft_learn":false}}' > "$d/config"
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --output "$d/user-owned.json" || exit 1
"$PY" - "$d/user-owned.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); assert m['mcpServers']['powerbi']['args']==['-y','powerbi-mcp-server@9.9.9','--tenant','user-tenant','--custom-auth']; assert 'powerbi' not in m['_coop']['managed_servers']
PY
# A COOP-managed powerbi-mcp-server entry from an earlier release is removed on
# the next sync, with the old power_bi toggle on and a tenant set (#93).
cat > "$d/retired.json" <<'JSON'
{"mcpServers":{"powerbi":{"command":"npx","args":["-y","powerbi-mcp-server@0.1.0","--authentication","azcli","--tenant","client-tenant","--readonly"],"env":{"AZURE_TOKEN_CREDENTIALS":"AzureCliCredential"}},"custom":{"command":"x"}},"_coop":{"schema_version":1,"managed_servers":["powerbi"]}}
JSON
printf '%s\n' '{"schema_version":1,"azure":{"tenant_id":"client-tenant"},"integrations":{"power_bi":true,"fabric":false,"power_bi_modeling":true,"azure_devops":false,"microsoft_learn":false}}' > "$d/config"
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --output "$d/retired.json" || exit 1
"$PY" - "$d/retired.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); s=m['mcpServers']
assert 'powerbi' not in s and 'powerbi-mcp-server' not in json.dumps(m)
assert m['_coop']['managed_servers']==['powerbi-modeling-mcp']
assert s['custom']=={'command':'x'}
assert '--readwrite' in s['powerbi-modeling-mcp']['args']
PY
# A tenant explicitly marked for another identity domain must never be routed
# into client-facing Fabric/Power BI servers.
printf '%s\n' '{"schema_version":1,"azure":{"tenant_id":"knowledge-tenant","purpose":"shared_knowledge"},"integrations":{"power_bi":true}}' > "$d/config"
if "$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --output "$d/wrong-domain.json" 2>"$d/wrong-domain.err"; then
  echo 'wrong-domain Azure tenant was accepted for client MCP servers' >&2
  exit 1
fi
grep -q 'reserved for client resources' "$d/wrong-domain.err" || exit 1
# Unmistakable pre-marker TODO/@latest COOP seeds migrate and are removed when not
# generated, including those of a retired server (powerbi, #93).
cat > "$d/legacy.json" <<'JSON'
{"mcpServers":{"powerbi":{"command":"npx","args":["-y","powerbi-mcp-server@latest","--tenant","TODO-tenant-id"]},"custom":{"command":"x"}}}
JSON
printf '%s\n' '{"schema_version":1,"azure":{"tenant_id":"client-tenant"},"integrations":{"power_bi":true,"fabric":false,"power_bi_modeling":false,"azure_devops":false,"microsoft_learn":false}}' > "$d/config"
"$PY" "$ROOT/lib/mcp_config.py" --config "$d/config" --output "$d/legacy.json" || exit 1
"$PY" - "$d/legacy.json" "$ROOT/config/mcp.example.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); assert 'powerbi' not in m['mcpServers']; assert 'custom' in m['mcpServers']
example=json.load(open(sys.argv[2])); assert example['mcpServers']=={}; assert '@latest' not in json.dumps(example)
PY
# pi-mcp-adapter 3.x reads mcp-adapter.json (U1). An old coop mcp.json next to it
# migrates once: its servers and _coop ownership carry over and it is removed. A
# legacy file without coop's marker is someone else's and is left alone.
m="$d/migrate"; mkdir -p "$m"
printf '%s\n' '{"mcpServers":{"custom":{"command":"custom"},"fabric":{"command":"npx","args":["-y","@microsoft/fabric-mcp@old"]}},"settings":{"idleTimeout":5},"_coop":{"schema_version":1,"managed_servers":["fabric"]}}' > "$m/mcp.json"
printf '%s\n' '{"schema_version":1,"azure":{"tenant_id":"tenant-1"},"integrations":{"fabric":true,"power_bi_modeling":false,"azure_devops":false,"microsoft_learn":false}}' > "$m/config"
"$PY" "$ROOT/lib/mcp_config.py" --config "$m/config" --project-cwd "$d/no-project" --output "$m/mcp-adapter.json"
[ ! -e "$m/mcp.json" ] || { echo "legacy coop mcp.json was not removed after migration"; exit 1; }
"$PY" - "$m/mcp-adapter.json" "$ROOT/config/release-manifest.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1])); manifest=json.load(open(sys.argv[2]))
assert m['mcpServers']['custom']=={'command':'custom'}, 'user server lost in migration'
assert m['mcpServers']['fabric']['args'][1]=='@microsoft/fabric-mcp@'+manifest['mcp_servers']['@microsoft/fabric-mcp'], 'managed server not regenerated'
assert m['settings']['idleTimeout']==5, 'adapter settings lost in migration'
assert 'fabric' in m['_coop']['managed_servers']
PY
printf '%s\n' '{"mcpServers":{"mine":{"command":"mine"}}}' > "$m/mcp.json"
"$PY" "$ROOT/lib/mcp_config.py" --config "$m/config" --project-cwd "$d/no-project" --output "$m/mcp-adapter.json"
grep -q '"mine"' "$m/mcp.json" || { echo "a legacy mcp.json coop does not own was touched"; exit 1; }
mkdir -p "$m/bad"; printf 'not json' > "$m/bad/mcp.json"
"$PY" "$ROOT/lib/mcp_config.py" --config "$m/config" --project-cwd "$d/no-project" --output "$m/bad/mcp-adapter.json"
[ -f "$m/bad/mcp-adapter.json" ] && [ "$(cat "$m/bad/mcp.json")" = "not json" ] || { echo "an unreadable legacy mcp.json blocked generation or was removed"; exit 1; }
# A launch's per-folder copy (--existing): starts from the shared file, writes only
# its own output, and leaves the shared file as it was.
before="$(cat "$m/mcp-adapter.json")"
"$PY" "$ROOT/lib/mcp_config.py" --config "$m/config" --project-cwd "$d/no-project" --existing "$m/mcp-adapter.json" --output "$m/mcp/0123456789ab.json"
[ "$(cat "$m/mcp-adapter.json")" = "$before" ] || { echo "--existing changed the shared file"; exit 1; }
"$PY" - "$m/mcp/0123456789ab.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
assert m['mcpServers']['custom']=={'command':'custom'}, 'the per-folder copy lost the user server'
assert 'fabric' in m['_coop']['managed_servers'], 'the per-folder copy lost coop ownership'
PY
# The launch writes both files from one run (--also-output): byte-for-byte what
# the two separate runs above write, including a legacy migration in the first.
a="$d/also"; mkdir -p "$a/two" "$a/one"
for x in two one; do printf '%s\n' '{"mcpServers":{"custom":{"command":"custom"},"fabric":{"command":"npx","args":["-y","@microsoft/fabric-mcp@old"]}},"_coop":{"schema_version":1,"managed_servers":["fabric"]}}' > "$a/$x/mcp.json"; done
"$PY" "$ROOT/lib/mcp_config.py" --config "$m/config" --project-cwd "$d/no-project" --output "$a/two/mcp-adapter.json"
"$PY" "$ROOT/lib/mcp_config.py" --config "$m/config" --project-cwd "$d/no-project" --existing "$a/two/mcp-adapter.json" --output "$a/two/mcp/f.json"
"$PY" "$ROOT/lib/mcp_config.py" --config "$m/config" --project-cwd "$d/no-project" --output "$a/one/mcp-adapter.json" --also-output "$a/one/mcp/f.json"
cmp -s "$a/two/mcp-adapter.json" "$a/one/mcp-adapter.json" && cmp -s "$a/two/mcp/f.json" "$a/one/mcp/f.json" || { echo "--also-output differs from two separate runs"; exit 1; }
[ ! -e "$a/one/mcp.json" ] || { echo "--also-output skipped the legacy migration"; exit 1; }
# A failed second write keeps the first and exits 3 (the launch then keeps the shared file).
mkdir -p "$a/blocker_dir"
rc=0; "$PY" "$ROOT/lib/mcp_config.py" --config "$m/config" --project-cwd "$d/no-project" --output "$a/one/mcp-adapter.json" --also-output "$a/blocker_dir" 2>"$a/also.err" || rc=$?
[ "$rc" = 3 ] && [ -f "$a/one/mcp-adapter.json" ] || { echo "--also-output failure should exit 3 and keep --output (rc=$rc err=$(cat "$a/also.err"))"; exit 1; }
# The managed endpoint's environment also comes from the sql_targets entry whose
# Fabric ids it carries (the wizard leaves environment_names blank); two sources
# that disagree resolve to neither, which the guardrails treat as production.
"$PY" - "$ROOT/lib" <<'PY'
import sys
sys.path.insert(0, sys.argv[1])
from mcp_config import target_environment
from warehouse_mcp import SqlEndpointTarget
ws, item = "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"
t = SqlEndpointTarget(url="u", scope="item", workspace_id=ws, item_id=item, validation_item_id=item, item_type="Warehouse")
entry = lambda: {"kind": "fabric_warehouse", "database": "WH", "workspace_id": ws, "item_id": item}
assert target_environment({"sql_targets": {"default_environment": "dev", "dev": entry()}}, t, "") == "dev"
assert target_environment({"sql_targets": {"default_environment": "dev", "prod": entry()}}, t, "") == "production"
assert target_environment({"sql_targets": {"default_environment": "dev", "dev": entry(), "prod": entry()}}, t, "") == ""
assert target_environment({"sql_targets": {"default_environment": "dev", "dev": entry()}}, t, "production") == ""
assert target_environment({}, t, "test") == "test"
assert target_environment({"sql_targets": {"default_environment": "dev", "dev": entry()}}, SqlEndpointTarget(url="g", scope="global"), "") == ""
PY
printf '  ✓ MCP config is pinned, safe, ownership-aware, and placeholder-free\n'
