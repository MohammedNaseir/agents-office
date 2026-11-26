#!/usr/bin/env bash
# End-to-end test of the kit in a throw-away Docker container, as a NON-root user, with the fakes
# (test/fake-claude, test/fake-gh) first on PATH: no tokens, no GitHub. SPEC §9.
#   bash test/run.sh [--image ubuntu:24.04|node:22-bookworm|...] [--keep]
# Container names: office-kit-test-<random>; always removed (unless --keep).
set -u
IMAGE="ubuntu:24.04"; KEEP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --image) IMAGE="$2"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    *) echo "usage: bash test/run.sh [--image <image>] [--keep]"; exit 2 ;;
  esac
done
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NAME="office-kit-test-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/office-kit-test.XXXXXX")"
FAILS=0
cleanup() {
  if [ "$KEEP" = 0 ]; then docker rm -f "$NAME" >/dev/null 2>&1; rm -rf "$WORK"; else echo "kept: container $NAME, files $WORK"; fi
}
trap cleanup EXIT

pass() { echo "PASS $*"; }
fail() { echo "FAIL $*"; FAILS=$((FAILS + 1)); }
# X '<bash code>': runs as the test user, fakes first on PATH, HOME as in a real login. The terminal
# language is Arabic unless a step says otherwise (a pipe would pick English): OFFICE_LANG=en office ...
X() {
  docker exec -u tester -w /home/tester -e HOME=/home/tester -e FAKE_GH_GIT_BASE=/home/tester/gitbase -e OFFICE_LANG=ar \
    -e PATH=/home/tester/fakebin:/home/tester/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    "$NAME" bash -c "$1"
}
# step '<name>' '<bash code>': PASS when the code exits 0.
step() {
  local out
  if out="$(X "$2" 2>&1)"; then pass "$1"; else fail "$1"; printf '%s\n' "$out" | tail -n 15 | sed 's/^/    /'; fi
}

echo "image: $IMAGE   container: $NAME"

# ---- build the container ----
# The kit goes in as a local git repository (what OFFICE_REPO points at), built here so the container needs no git.
mkdir -p "$WORK/kit-repo"
( cd "$KIT" && git ls-files -z -co --exclude-standard | tar --null -T - -cf - ) | tar -C "$WORK/kit-repo" -xf -
( cd "$WORK/kit-repo" && git init -q -b main && git add -A && git -c user.name=t -c user.email=t@t commit -qm "kit under test" )
cat > "$WORK/answers.json" <<'JSON'
{"owner":"صاحب التجربة","timezone":"Asia/Riyadh","plan":"economy","github":{"user":"octo-test","orgs":[]},
 "projects":[{"name":"متجر","id":"shop","repos":["octo-test/demo"]}],"password":"correct horse battery staple",
 "team":true,"brand":{"name":"علامة","id":"acme","about":"متجر قهوة للشباب","platforms":["instagram","tiktok"]},
 "people":{"marketing":"ريم","writer":"لينا","social":"فارس","analyst":"جنى","design":"تالا","designer":"مها","editor":"باسل"}}
JSON
cat > "$WORK/answers-noteam.json" <<'JSON'
{"owner":"صاحب التجربة","timezone":"Asia/Riyadh","plan":"economy","github":{"user":"octo-test","orgs":[]},
 "projects":[{"name":"متجر","id":"shop","repos":["octo-test/demo"]}],"team":false,"password":"correct horse battery staple"}
JSON
cat > "$WORK/answers-codex.json" <<'JSON'
{"owner":"صاحب التجربة","timezone":"Asia/Riyadh","plan":"economy","engine":"codex","github":{"user":"octo-test","orgs":[]},
 "projects":[{"name":"متجر","id":"shop","repos":["octo-test/demo"]}],"team":false,"password":"correct horse battery staple"}
JSON
cat > "$WORK/helpers.sh" <<'SH'
# Helpers for the engine steps (run inside the container as the test user).
# arabic: reads stdin, succeeds when it holds Arabic letters.
arabic() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.exit(/[\u0600-\u06FF]/.test(s)?0:1))'; }
wait_page() { for i in $(seq 1 30); do curl -sf -b /tmp/cj http://127.0.0.1:4800/api/status >/dev/null && return 0; sleep 1; done; return 1; }
# order_to <agent> <text>: an order from the page; waits for the answer and prints it.
order_to() {
  curl -sf -b /tmp/cj -H "content-type: application/json" -H "Origin: http://127.0.0.1:4800" -d "{\"agent\":\"$1\",\"kind\":\"order\",\"text\":\"$2\"}" http://127.0.0.1:4800/api/note >/dev/null || return 1
  for i in $(seq 1 40); do
    r=$(curl -sf -b /tmp/cj http://127.0.0.1:4800/api/status | T="$2" node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const n=JSON.parse(s).notes.find(n=>n.kind==="order"&&n.text===process.env.T&&n.reply);console.log(n?n.reply:"")})')
    [ -n "$r" ] && { echo "$r"; return 0; }
    sleep 1
  done
  return 1
}
# last_engine <agent>: "<engine> <priced>" of the agent's last usage row.
last_engine() { A="$1" node -e 'const r=require("fs").readFileSync(process.env.HOME+"/office/state/usage.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse).filter(x=>x.agent===process.env.A).pop();console.log(r?r.engine+" "+r.priced:"none")'; }
SH
cat > "$WORK/answers-noprog.json" <<'JSON'
{"owner":"صاحب التجربة","timezone":"Asia/Riyadh","plan":"economy","port":4811,"programming":false,"team":true,"password":"correct horse battery staple",
 "brand":{"name":"علامة","id":"acme","about":"متجر قهوة للشباب","platforms":["instagram"]}}
JSON
cat > "$WORK/prog.json" <<'JSON'
{"github":{"user":"octo-test","orgs":[]},"projects":[{"name":"متجر","id":"shop","repos":["octo-test/demo"]}]}
JSON
cat > "$WORK/brand2.json" <<'JSON'
{"brand":{"name":"Second Brand","about":"another","platforms":["x"]}}
JSON
cat > "$WORK/add.json" <<'JSON'
{"project":{"name":"مدونة","id":"blog","repos":["octo-test/demo"]}}
JSON
docker image inspect "$IMAGE" >/dev/null 2>&1 || docker pull -q "$IMAGE" >/dev/null
docker run -d --init --name "$NAME" "$IMAGE" sleep 3600 >/dev/null || { echo "FAIL could not start the container"; exit 1; }
docker exec "$NAME" bash -c 'apt-get update -qq >/dev/null 2>&1 && apt-get install -y -qq sudo >/dev/null 2>&1; id tester >/dev/null 2>&1 || useradd -m -s /bin/bash tester; echo "tester ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/tester; mkdir -p /home/tester/fakebin' || { echo "FAIL container preparation"; exit 1; }
docker cp "$WORK/kit-repo" "$NAME:/home/tester/kit-repo"
docker cp "$WORK/answers.json" "$NAME:/home/tester/answers.json"
docker cp "$WORK/add.json" "$NAME:/home/tester/add.json"
docker cp "$WORK/answers-noteam.json" "$NAME:/home/tester/answers-noteam.json"
docker cp "$WORK/answers-codex.json" "$NAME:/home/tester/answers-codex.json"
docker cp "$WORK/helpers.sh" "$NAME:/home/tester/helpers.sh"
docker cp "$WORK/answers-noprog.json" "$NAME:/home/tester/answers-noprog.json"
docker cp "$WORK/prog.json" "$NAME:/home/tester/prog.json"
docker cp "$WORK/brand2.json" "$NAME:/home/tester/brand2.json"
docker cp "$KIT/test/fake-claude" "$NAME:/home/tester/fakebin/claude"
docker cp "$KIT/test/fake-gh" "$NAME:/home/tester/fakebin/gh"
docker cp "$KIT/test/fake-codex" "$NAME:/home/tester/fakebin/codex"
docker exec "$NAME" bash -c 'chown -R tester:tester /home/tester; chmod +x /home/tester/fakebin/*'

# ---- the steps of SPEC §9 ----
step "install.sh from the local checkout with an answers file" \
  'git --version >/dev/null 2>&1; OFFICE_REPO=/home/tester/kit-repo OFFICE_ANSWERS=/home/tester/answers.json OFFICE_NO_START=1 bash /home/tester/kit-repo/install.sh && test -x ~/.local/bin/office && test -f ~/office/config/office.json && test -f ~/office/agents/manager/instructions.md && test "$(stat -c %a ~/office/.env)" = 600'
step "install.sh again, piped (curl | bash style), changes nothing harmful" \
  'cat /home/tester/kit-repo/install.sh | OFFICE_REPO=/home/tester/kit-repo OFFICE_ANSWERS=/home/tester/answers.json OFFICE_NO_START=1 bash'
step "install.sh with OFFICE_LANG=en gives the same config as with ar, and prints no Arabic" '
  . ~/helpers.sh
  out=$(OFFICE_LANG=en OFFICE_DIR=/home/tester/office-en OFFICE_REPO=/home/tester/kit-repo OFFICE_ANSWERS=/home/tester/answers.json OFFICE_NO_START=1 bash /home/tester/kit-repo/install.sh 2>&1); rc=$?
  ln -sf ~/office/bin/office ~/.local/bin/office
  [ $rc = 0 ] || { echo "$out"; exit 1; }
  echo "$out" | head -n 1 | grep -q "^Language: English"
  if echo "$out" | arabic; then echo "$out" | grep -P "[\x{0600}-\x{06FF}]" || true; exit 1; fi
  node -e "const a=require(\"/home/tester/office/config/office.json\"), b=require(\"/home/tester/office-en/config/office.json\"); require(\"assert\").deepStrictEqual(a,b)"
  rm -rf ~/office-en'
step "office doctor" 'office doctor'
step "office start" 'office start'
step "login page returns 200" 'test "$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:4800/login.html)" = 200'
step "wrong password is refused, right one logs in" '
  test "$(curl -s -o /dev/null -w "%{http_code}" -H "content-type: application/json" -d "{\"password\":\"nope nope nope\"}" http://127.0.0.1:4800/api/login)" = 401
  curl -sf -c /tmp/cj -H "content-type: application/json" -d "{\"password\":\"correct horse battery staple\"}" http://127.0.0.1:4800/api/login'
step "/api/status lists the eleven agents, the seven of the team shared" '
  curl -sf -b /tmp/cj http://127.0.0.1:4800/api/status | node -e "let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>{const ids=JSON.parse(s).agents.map(a=>a.id).sort().join(\",\");console.log(ids);const sh=JSON.parse(s).agents.filter(a=>a.shared).length;process.exit(ids===\"analyst,design,designer,editor,github,manager,marketing,monitor,project-shop,social,writer\"&&sh===7?0:1)})"'
step "the brand folder has its brand.md, board.md and production.md" '
  d=~/office/workspace/_teams/content; test -s $d/acme/brand.md && grep -q "علامة" $d/acme/brand.md && grep -q "instagram" $d/acme/brand.md && test -f $d/board.md && test -f $d/production.md && grep -q "acme" ~/office/agents/marketing/instructions.md && ! grep -q "{{" ~/office/agents/*/instructions.md'
step "office run manager produces a report file" 'office run manager >/dev/null && ls ~/office/reports/*/manager-*.md'
step "an order written through the API is answered by a scheduler-started run" '
  curl -sf -b /tmp/cj -H "content-type: application/json" -H "Origin: http://127.0.0.1:4800" -d "{\"agent\":\"github\",\"kind\":\"order\",\"text\":\"hello\"}" http://127.0.0.1:4800/api/note >/dev/null
  for i in $(seq 1 40); do
    r=$(curl -sf -b /tmp/cj http://127.0.0.1:4800/api/status | node -e "let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>{const n=JSON.parse(s).notes.find(n=>n.kind===\"order\"&&n.reply);console.log(n?n.reply:\"\")})")
    [ -n "$r" ] && { echo "$r"; grep -q "github (orders)" ~/office/logs/scheduler.log; exit $?; }
    sleep 1
  done; exit 1'
step "an order to the marketing head is answered by a scheduler-started order run; the team sees the shared folder" '
  curl -sf -b /tmp/cj -H "content-type: application/json" -H "Origin: http://127.0.0.1:4800" -d "{\"agent\":\"marketing\",\"kind\":\"order\",\"text\":\"plan the week\"}" http://127.0.0.1:4800/api/note >/dev/null
  for i in $(seq 1 40); do
    r=$(curl -sf -b /tmp/cj http://127.0.0.1:4800/api/status | node -e "let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>{const n=JSON.parse(s).notes.find(n=>n.kind===\"order\"&&n.agent===\"marketing\"&&n.reply);console.log(n?n.reply:\"\")})")
    [ -n "$r" ] && { echo "$r"; grep -q "marketing (orders)" ~/office/logs/scheduler.log; exit $?; }
    sleep 1
  done; exit 1'
step "an on-demand member (writer) answers an order too, run with --orders" '
  curl -sf -b /tmp/cj -H "content-type: application/json" -H "Origin: http://127.0.0.1:4800" -d "{\"agent\":\"writer\",\"kind\":\"order\",\"text\":\"write a caption\"}" http://127.0.0.1:4800/api/note >/dev/null
  for i in $(seq 1 40); do
    r=$(curl -sf -b /tmp/cj http://127.0.0.1:4800/api/status | node -e "let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>{const n=JSON.parse(s).notes.find(n=>n.kind===\"order\"&&n.agent===\"writer\"&&n.reply);console.log(n?n.reply:\"\")})")
    [ -n "$r" ] && { echo "$r"; grep -q "writer (orders)" ~/office/logs/scheduler.log; exit $?; }
    sleep 1
  done; exit 1'
step "office engine lists the three engines" '
  out=$(office engine) && echo "$out" | grep -q "claude" && echo "$out" | grep -q "codex" && echo "$out" | grep -q "gemini" && [ "$(echo "$out" | grep -c " — ")" = 3 ] && echo "$out" | grep "codex" | grep -q "مثبّت ومسجّل" && echo "$out" | grep "gemini" | grep -q "غير مثبّت"'
step "office engine codex --agent writer: an order to writer is answered through fake-codex" '
  set -e; . ~/helpers.sh
  office engine codex --agent writer
  wait_page
  r=$(order_to writer "on codex please"); echo "$r" | grep -q "fake codex reply"
  [ "$(last_engine writer)" = "codex false" ]
  curl -sf -b /tmp/cj http://127.0.0.1:4800/api/status | node -e "let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>{const a=JSON.parse(s).agents.find(a=>a.id===\"writer\");process.exit(a.engine===\"codex\"&&a.engine_choice===\"codex\"?0:1)})"'
step "office engine default --agent writer puts it back on claude" '
  set -e; . ~/helpers.sh
  office engine default --agent writer
  wait_page
  r=$(order_to writer "back on claude"); echo "$r" | grep -q "fake reply"
  if echo "$r" | grep -q codex; then exit 1; fi
  [ "$(last_engine writer)" = "claude true" ]
  if grep -q "\"engine\"" ~/office/state/settings.json; then exit 1; fi'
step "office engine gemini refuses when gemini is not installed, and works with --force" '
  set -e
  if office engine gemini >/tmp/eg 2>&1; then exit 1; fi
  grep -q "غير مثبّت" /tmp/eg
  if grep -q "\"engine\"" ~/office/config/office.json; then exit 1; fi
  office engine gemini --force >/dev/null; grep -q "\"engine\": \"gemini\"" ~/office/config/office.json
  office engine claude >/dev/null
  if grep -q "\"engine\"" ~/office/config/office.json; then exit 1; fi
  if office engine nonsense >/dev/null 2>&1; then exit 1; fi
  if office engine codex --agent nobody >/dev/null 2>&1; then exit 1; fi'
step "the page API: an agent engine and the runs cap are saved and validated" '
  set -e; . ~/helpers.sh
  wait_page
  post() { curl -s -o /tmp/pr -w "%{http_code}" -b /tmp/cj -H "content-type: application/json" -H "Origin: http://127.0.0.1:4800" -d "$2" http://127.0.0.1:4800$1; }
  [ "$(post /api/agent "{\"id\":\"social\",\"engine\":\"codex\"}")" = 200 ]; node -e "const s=JSON.parse(require(\"fs\").readFileSync(\"/tmp/pr\",\"utf8\"));const a=s.agents.find(a=>a.id===\"social\");process.exit(a.engine_choice===\"codex\"&&a.engine===\"codex\"?0:1)"
  [ "$(post /api/agent "{\"id\":\"social\",\"engine\":\"nonsense\"}")" = 400 ]
  [ "$(post /api/agent "{\"id\":\"social\",\"engine\":\"\"}")" = 200 ]; node -e "const s=JSON.parse(require(\"fs\").readFileSync(\"/tmp/pr\",\"utf8\"));const a=s.agents.find(a=>a.id===\"social\");process.exit(a.engine_choice===\"\"&&a.engine===\"claude\"?0:1)"
  [ "$(post /api/budget "{\"runs\":12}")" = 200 ]; node -e "const s=JSON.parse(require(\"fs\").readFileSync(\"/tmp/pr\",\"utf8\"));process.exit(s.daily_runs===12&&s.engines.length===3&&s.engine===\"claude\"?0:1)"
  [ "$(post /api/budget "{\"runs\":-3}")" = 400 ]; [ "$(post /api/budget "{\"runs\":1.5}")" = 400 ]; [ "$(post /api/budget "{}")" = 400 ]
  [ "$(post /api/budget "{\"usd\":3}")" = 200 ]; node -e "const s=JSON.parse(require(\"fs\").readFileSync(\"/tmp/pr\",\"utf8\"));process.exit(s.daily_runs===12&&s.usage.daily_budget_usd===3?0:1)"
  [ "$(post /api/budget "{\"runs\":null,\"usd\":2}")" = 200 ]'
step "a write as writer into a post folder is accepted, into brand.md refused" '
  cd ~/office
  node -e "const l=require(\"./bin/lib\"); const a=l.writeWorkspaceFile(\"writer\",\"acme/posts/2026-11-23-x/copy.md\",\"hi\",true); const b=l.writeWorkspaceFile(\"writer\",\"acme/brand.md\",\"bad\",true); process.exit(a===\"\"&&b!==\"\"?0:1)"
  grep -q hi workspace/_teams/content/acme/posts/2026-11-23-x/copy.md && ! grep -q bad workspace/_teams/content/acme/brand.md'
step "a project follower clones its repository through gh (private-repo path)" '
  mkdir -p ~/seed ~/gitbase/octo-test && cd ~/seed && git init -q -b main && echo hi > a && git add a && git -c user.name=t -c user.email=t@t commit -qm first && git clone -q --bare ~/seed ~/gitbase/octo-test/demo
  office run project-shop >/dev/null && test -d ~/office/mirrors/shop/demo/.git && ls ~/office/reports/*/project-shop-*.md'
step "office add project adds a twelfth agent that appears in the status" '
  office add project --answers /home/tester/add.json
  for i in $(seq 1 20); do
    curl -sf -b /tmp/cj http://127.0.0.1:4800/api/status | node -e "let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>{const ids=JSON.parse(s).agents.map(a=>a.id);process.exit(ids.length===12&&ids.includes(\"project-blog\")?0:1)})" && exit 0
    sleep 1
  done; exit 1'
step "office remove team, then add team again (shared folder kept); add brand" '
  office remove team
  node -e "const c=require(\"./office/config/office.json\"); process.exit(c.agents.length===5&&!c.agents.some(a=>a.share)&&!c.agents.find(a=>a.id===\"manager\").team.includes(\"marketing\")?0:1)"
  test -s ~/office/workspace/_teams/content/acme/brand.md
  office add team --answers /home/tester/answers.json
  node -e "const c=require(\"./office/config/office.json\"); process.exit(c.agents.length===12&&c.agents.filter(a=>a.share===\"content\").length===7&&c.agents.find(a=>a.id===\"manager\").team.includes(\"design\")?0:1)"
  office add brand --answers /home/tester/brand2.json
  test -s ~/office/workspace/_teams/content/second-brand/brand.md && grep -q "second-brand" ~/office/agents/marketing/instructions.md && grep -q acme ~/office/agents/marketing/instructions.md'
step "office plan switches the heads schedules and models" '
  office plan standard && node -e "const c=require(\"./office/config/office.json\"); const m=c.agents.find(a=>a.id===\"marketing\"), d=c.agents.find(a=>a.id===\"design\"), w=c.agents.find(a=>a.id===\"editor\"); process.exit(m.schedule.daily[0]===\"19:30\"&&d.schedule.daily[0]===\"21:00\"&&w.default_model===\"sonnet\"?0:1)"
  office plan economy && node -e "const c=require(\"./office/config/office.json\"); const m=c.agents.find(a=>a.id===\"marketing\"), w=c.agents.find(a=>a.id===\"editor\"); process.exit(m.schedule.on_demand&&w.default_model===\"haiku\"?0:1)"'
step "an office set up with team:false has four agents and no _teams folder" '
  git clone -q ~/kit-repo ~/office2 && cd ~/office2 && node -e "require(\"./bin/setup\").setup({answersFile:\"/home/tester/answers-noteam.json\"}).then(()=>process.exit(0))" >/dev/null
  node -e "const c=require(\"/home/tester/office2/config/office.json\"); process.exit(c.agents.length===4&&!c.agents.some(a=>a.share)?0:1)"
  ! test -e ~/office2/workspace/_teams'
step "a fresh install with engine codex in the answers runs the manager through fake-codex" '
  set -e
  git clone -q ~/kit-repo ~/office3 && cd ~/office3 && node -e "require(\"./bin/setup\").setup({answersFile:\"/home/tester/answers-codex.json\"}).then(()=>process.exit(0))" >/dev/null
  node -e "const c=require(\"/home/tester/office3/config/office.json\"); process.exit(c.engine===\"codex\"&&c.daily_runs===30?0:1)"
  ~/office3/bin/office run manager >/dev/null; ls ~/office3/reports/*/manager-*.md >/dev/null
  node -e "const r=require(\"fs\").readFileSync(\"/home/tester/office3/state/usage.jsonl\",\"utf8\").split(\"\\n\").filter(Boolean).map(JSON.parse); process.exit(r.length&&r.every(x=>x.engine===\"codex\")?0:1)"
  grep -rq "fake-codex" ~/office3/state
  cd ~/office3; node -e "const l=require(\"./bin/lib\"); const s=l.buildStatus(); process.exit(s.engine===\"codex\"&&s.agents.every(a=>a.engine===\"codex\"||a.id===\"monitor\"||a.engine)?0:1)"'
step "office remove project, plan, backup" '
  office remove project blog && office plan standard && office plan economy && office backup && test -d ~/office/backup/.git && ! find ~/office/backup -name auth.json -o -name .env | grep -q .'
step "office update: refuses local changes, then fast-forwards" '
  cd ~/office && echo x >> VERSION && ! office update >/dev/null 2>&1 && git checkout -q VERSION
  cd ~/kit-repo && echo 1.0.1 > VERSION && git -c user.name=t -c user.email=t@t commit -qam bump
  office update && test "$(cat ~/office/VERSION)" = 1.0.1'
step "autostart and domain dry runs print what they would do" '
  office autostart on --dry-run | grep -q "ExecStart=" && office domain office.example.com --dry-run | grep -q "reverse_proxy"'
step "office logs, version, help" 'office logs scheduler --no-follow -n 3 | grep -q scheduler && office version && office help | grep -q setup'
step "office lang shows, saves and clears the choice" '
  set -e; . ~/helpers.sh
  git clone -q ~/kit-repo ~/office-lang && cd ~/office-lang
  export -n OFFICE_LANG; unset OFFICE_LANG
  ./bin/office lang | grep -q "English (automatic)"
  ./bin/office lang ar | grep -q "ar\|العربية"; grep -q "^OFFICE_LANG=ar$" .env
  ./bin/office lang | arabic
  OFFICE_LANG=en ./bin/office lang | grep -q "English (from the OFFICE_LANG variable)"
  ./bin/office lang en >/dev/null; grep -q "^OFFICE_LANG=en$" .env; [ "$(grep -c OFFICE_LANG .env)" = 1 ]
  ./bin/office lang | grep -q "English (from the .env file)"
  ./bin/office lang auto >/dev/null; ! grep -q OFFICE_LANG .env 2>/dev/null
  if ./bin/office lang fr >/dev/null 2>&1; then exit 1; fi
  ./bin/office help | grep -q "office lang"'
step "office help, status, doctor, versions, engine: English has no Arabic, Arabic has Arabic" '
  set -e; . ~/helpers.sh
  noar() { if arabic; then exit 1; fi; }
  OFFICE_LANG=en office help | noar
  OFFICE_LANG=en office status | noar
  OFFICE_LANG=en office doctor | grep -E "^(✓|✗)" | noar
  OFFICE_LANG=en office doctor | head -n 1 | noar
  OFFICE_LANG=en office versions | head -n 1 | noar
  OFFICE_LANG=en office engine | head -n 1 | noar
  OFFICE_LANG=en office engine | grep gemini | grep -q "not installed"
  OFFICE_LANG=ar office help | arabic
  OFFICE_LANG=ar office status | arabic
  OFFICE_LANG=ar office doctor | arabic
  OFFICE_LANG=ar office versions | head -n 1 | arabic
  OFFICE_LANG=ar office engine | grep gemini | arabic
  OFFICE_LANG=en office doctor | grep -q "Everything is fine"
  OFFICE_LANG=en office status | grep -q "^Agents: "
  OFFICE_LANG=en office run nobody 2>&1 | grep -q "There is no agent named nobody"'
step "unattended setup with OFFICE_LANG=en and ar writes the same config" '
  set -e; . ~/helpers.sh
  for l in en ar; do
    git clone -q ~/kit-repo ~/office-$l && cd ~/office-$l && OFFICE_LANG=$l node -e "require(\"./bin/setup\").setup({answersFile:\"/home/tester/answers.json\"}).then(()=>process.exit(0))" >/tmp/setup-$l.txt
    cd ~
  done
  node -e "const r=n=>require(\"/home/tester/office-\"+n+\"/config/office.json\"); require(\"assert\").deepStrictEqual(r(\"en\"),r(\"ar\"))"
  ! arabic < /tmp/setup-en.txt; arabic < /tmp/setup-ar.txt'
step "interactive office setup in English through a pseudo-terminal, answers y/n" '
  set -e; . ~/helpers.sh
  cd ~/office-en
  printf "\n\n\n\n\n\n\n\n\ny\nn\ny\ny\nn\n\n\n\n\n\n\n\nn\n" > /tmp/ans.txt
  OFFICE_LANG=en OFFICE_MODEL_SRC=/nonexistent script -qec "bin/office setup" /dev/null < /tmp/ans.txt > /tmp/pty.txt
  tr -d "\r" < /tmp/pty.txt > /tmp/pty2.txt
  grep -q "^Language: English" /tmp/pty2.txt
  grep -q "(yes/no)" /tmp/pty2.txt && grep -q "Do you want a marketing and design team" /tmp/pty2.txt && grep -q "Page password\|Change the page password" /tmp/pty2.txt
  sed -E "s/\[[^]]*\]//g; s/\"[^\"]*\"//g" /tmp/pty2.txt | grep -v "^!" > /tmp/pty3.txt
  if arabic < /tmp/pty3.txt; then cat /tmp/pty3.txt; exit 1; fi
  node -e "const c=require(\"/home/tester/office-en/config/office.json\"); process.exit(c.agents.length===11&&c.agents.some(a=>a.id===\"project-shop\")&&c.brands.length===1?0:1)"
  cd ~; rm -rf ~/office-en ~/office-ar ~/office-lang'
step "yes/no accepts y, yes and نعم in both languages" '
  cd ~/kit-repo && for a in y yes نعم ن; do for l in en ar; do r=$(printf "%s\n" "$a" | OFFICE_LANG=$l node -e "const s=require(\"./bin/setup\");s.askYes(\"q\",false).then(v=>{console.log(v);process.exit(0)})" | tail -n 1 | awk "{print \$NF}"); [ "$r" = true ] || { echo "$a/$l: $r"; exit 1; }; done; done
  for a in n no لا; do r=$(printf "%s\n" "$a" | OFFICE_LANG=en node -e "const s=require(\"./bin/setup\");s.askYes(\"q\",true).then(v=>{console.log(v);process.exit(0)})" | tail -n 1 | awk "{print \$NF}"); [ "$r" = false ] || { echo "$a: $r"; exit 1; }; done'
step "an office with no programming: nine agents, no github, doctor needs no gh, the manager reports" '
  set -e; . ~/helpers.sh
  git clone -q ~/kit-repo ~/office-np && cd ~/office-np && node -e "require(\"./bin/setup\").setup({answersFile:\"/home/tester/answers-noprog.json\"}).then(()=>process.exit(0))" >/dev/null
  node -e "const c=require(\"/home/tester/office-np/config/office.json\"); const ids=c.agents.map(a=>a.id).sort().join(\",\"); require(\"assert\").strictEqual(ids,\"analyst,design,designer,editor,manager,marketing,monitor,social,writer\"); require(\"assert\").deepStrictEqual(c.github,{}); require(\"assert\").deepStrictEqual(c.projects,[]); require(\"assert\").deepStrictEqual(c.agents.find(a=>a.id===\"manager\").team,[\"marketing\",\"design\"])"
  ! grep -q "{{" agents/*/instructions.md; ! test -e agents/github
  node -e "const s=require(\"./bin/lib\").buildStatus(); process.exit(s.agents.length===9&&!s.agents.some(a=>a.id===\"github\"||a.project)?0:1)"
  OFFICE_LANG=en ./bin/office status | grep -v "github" >/dev/null; ! OFFICE_LANG=en ./bin/office status | grep -q "github"
  mkdir -p ~/fakebin-nogh && ln -sf ~/fakebin/claude ~/fakebin-nogh/claude
  PATH=/home/tester/fakebin-nogh:$(echo "$PATH" | sed "s#/home/tester/fakebin:##")
  if command -v gh >/dev/null; then echo "a gh is on PATH"; exit 1; fi
  OFFICE_LANG=en ./bin/office doctor > /tmp/dnp; rc=$?; cat /tmp/dnp
  [ $rc = 0 ]; grep -q "The programming department is not set up" /tmp/dnp; ! grep -q "gh" /tmp/dnp | grep -q "✗" || true
  if grep -q "^✗" /tmp/dnp; then exit 1; fi
  ./bin/office run manager >/dev/null; ls reports/*/manager-*.md >/dev/null'
step "office add project on an office without programming says to add programming first, in both languages" '
  cd ~/office-np
  if OFFICE_LANG=en ./bin/office add project --answers /home/tester/add.json >/tmp/o1 2>&1; then exit 1; fi
  grep -q "run office add programming first" /tmp/o1
  if OFFICE_LANG=ar ./bin/office add project --answers /home/tester/add.json >/tmp/o2 2>&1; then exit 1; fi
  grep -q "office add programming" /tmp/o2
  if OFFICE_LANG=en ./bin/office remove programming >/dev/null 2>&1; then exit 1; fi'
step "office add programming adds github and a project; office remove programming takes them away and keeps their folders" '
  set -e; cd ~/office-np
  OFFICE_LANG=en ./bin/office add programming --answers /home/tester/prog.json
  node -e "const c=require(\"/home/tester/office-np/config/office.json\"); const ids=c.agents.map(a=>a.id); require(\"assert\").strictEqual(c.agents.length,11); require(\"assert\").ok(ids.includes(\"github\")&&ids.includes(\"project-shop\")); require(\"assert\").deepStrictEqual(c.agents.find(a=>a.id===\"manager\").team,[\"github\",\"project-shop\",\"marketing\",\"design\"]); require(\"assert\").strictEqual(c.github.user,\"octo-test\"); require(\"assert\").strictEqual(c.projects.length,1)"
  test -s agents/github/instructions.md; test -s agents/project-shop/instructions.md; grep -q "project-shop\|متجر" agents/manager/instructions.md
  if OFFICE_LANG=en ./bin/office add programming --answers /home/tester/prog.json >/dev/null 2>&1; then exit 1; fi
  OFFICE_LANG=en ./bin/office remove programming
  node -e "const c=require(\"/home/tester/office-np/config/office.json\"); require(\"assert\").strictEqual(c.agents.length,9); require(\"assert\").deepStrictEqual(c.github,{}); require(\"assert\").deepStrictEqual(c.projects,[]); require(\"assert\").deepStrictEqual(c.agents.find(a=>a.id===\"manager\").team,[\"marketing\",\"design\"])"
  test -d agents/github; test -d agents/project-shop
  node -e "require(\"/home/tester/office-np/bin/setup\").setup({answersFile:\"/home/tester/answers-noprog.json\"}).then(()=>process.exit(0))" >/dev/null
  node -e "const c=require(\"/home/tester/office-np/config/office.json\"); process.exit(c.agents.length===9?0:1)"'
step "interactive setup answering n to the programming question asks no GitHub or project question; names show in Latin, stored in Arabic" '
  set -e; . ~/helpers.sh
  git clone -q ~/kit-repo ~/office-pty && cd ~/office-pty
  mkdir -p state; node -e "require(\"./bin/set-password\").store(\"correct horse battery staple\",false)"
  printf "Test Owner\n\n\n\nn\n\n\nAcme\nA coffee shop\n\n\n\n\n\n\n\n\n\nn\n" > /tmp/ans2.txt
  OFFICE_LANG=en OFFICE_MODEL_SRC=/nonexistent script -qec "bin/office setup" /dev/null < /tmp/ans2.txt > /tmp/pty.txt
  tr -d "\r" < /tmp/pty.txt > /tmp/pty2.txt
  grep -q "Do you want the programming department (following your projects on GitHub)? (yes/no)" /tmp/pty2.txt
  if grep -qi "Your GitHub user name\|GitHub organizations you\|Name of the GitHub follower\|Project name:\|Another project\|Add a project" /tmp/pty2.txt; then cat /tmp/pty2.txt; exit 1; fi
  grep -q "Press Enter to keep the suggested Arabic name" /tmp/pty2.txt
  grep -q "Name of the general manager \[Salem\]" /tmp/pty2.txt; grep -q "\[Reem\]" /tmp/pty2.txt; grep -q "\[Basel\]" /tmp/pty2.txt
  grep -oE "Name of [^:]*\[[^]]*\]" /tmp/pty2.txt > /tmp/names.txt; test "$(wc -l < /tmp/names.txt)" = 8
  if arabic < /tmp/names.txt; then cat /tmp/names.txt; exit 1; fi
  node -e "const c=require(\"/home/tester/office-pty/config/office.json\"); const p=id=>c.agents.find(a=>a.id===id).person; require(\"assert\").deepStrictEqual([p(\"manager\"),p(\"marketing\"),p(\"editor\"),c.agents.length,c.projects.length],[\"سالم\",\"ريم\",\"باسل\",9,0])"
  cd ~; rm -rf ~/office-pty'
step "office stop" 'office stop && sleep 1 && ! curl -sf -o /dev/null http://127.0.0.1:4800/login.html && ! test -e ~/office/state/run/serve.pid'

echo
if [ "$FAILS" -gt 0 ]; then echo "RESULT: $FAILS step(s) FAILED on $IMAGE"; exit 1; fi
echo "RESULT: all steps passed on $IMAGE"
