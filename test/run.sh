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
# X '<bash code>': runs as the test user, fakes first on PATH, HOME as in a real login.
X() {
  docker exec -u tester -w /home/tester -e HOME=/home/tester -e FAKE_GH_GIT_BASE=/home/tester/gitbase \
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
docker cp "$WORK/brand2.json" "$NAME:/home/tester/brand2.json"
docker cp "$KIT/test/fake-claude" "$NAME:/home/tester/fakebin/claude"
docker cp "$KIT/test/fake-gh" "$NAME:/home/tester/fakebin/gh"
docker exec "$NAME" bash -c 'chown -R tester:tester /home/tester; chmod +x /home/tester/fakebin/*'

# ---- the steps of SPEC §9 ----
step "install.sh from the local checkout with an answers file" \
  'git --version >/dev/null 2>&1; OFFICE_REPO=/home/tester/kit-repo OFFICE_ANSWERS=/home/tester/answers.json OFFICE_NO_START=1 bash /home/tester/kit-repo/install.sh && test -x ~/.local/bin/office && test -f ~/office/config/office.json && test -f ~/office/agents/manager/instructions.md && test "$(stat -c %a ~/office/.env)" = 600'
step "install.sh again, piped (curl | bash style), changes nothing harmful" \
  'cat /home/tester/kit-repo/install.sh | OFFICE_REPO=/home/tester/kit-repo OFFICE_ANSWERS=/home/tester/answers.json OFFICE_NO_START=1 bash'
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
step "office remove project, plan, backup" '
  office remove project blog && office plan standard && office plan economy && office backup && test -d ~/office/backup/.git && ! find ~/office/backup -name auth.json -o -name .env | grep -q .'
step "office update: refuses local changes, then fast-forwards" '
  cd ~/office && echo x >> VERSION && ! office update >/dev/null 2>&1 && git checkout -q VERSION
  cd ~/kit-repo && echo 1.0.1 > VERSION && git -c user.name=t -c user.email=t@t commit -qam bump
  office update && test "$(cat ~/office/VERSION)" = 1.0.1'
step "autostart and domain dry runs print what they would do" '
  office autostart on --dry-run | grep -q "ExecStart=" && office domain office.example.com --dry-run | grep -q "reverse_proxy"'
step "office logs, version, help" 'office logs scheduler --no-follow -n 3 | grep -q scheduler && office version && office help | grep -q setup'
step "office stop" 'office stop && sleep 1 && ! curl -sf -o /dev/null http://127.0.0.1:4800/login.html && ! test -e ~/office/state/run/serve.pid'

echo
if [ "$FAILS" -gt 0 ]; then echo "RESULT: $FAILS step(s) FAILED on $IMAGE"; exit 1; fi
echo "RESULT: all steps passed on $IMAGE"
