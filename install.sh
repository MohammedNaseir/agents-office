#!/usr/bin/env bash
# Office Kit installer (SPEC §6). Safe to pipe from curl and to run again.
#   bash install.sh                      from a checkout of the kit
#   curl -fsSL <address>/install.sh | bash
# Environment: OFFICE_REPO (git address or local path to clone from), OFFICE_DIR (default ~/office),
#   OFFICE_VERSION (a tag; default: the newest tag, or the default branch when there are none),
#   OFFICE_ANSWERS (answers file: fully unattended), OFFICE_NO_START=1 (do not start at the end).
# All of it is inside main() so a half-downloaded script runs nothing. Every command that could read
# standard input gets </dev/null: with `curl | bash` standard input IS this script.

# Maintainers: the address people install from goes here (or they set OFFICE_REPO).
DEFAULT_REPO="https://github.com/MohammedNaseir/agents-office.git"
NODE_VERSION="v22.12.0"

# Terminal language (the same choice as bin/i18n.js): OFFICE_LANG, then OFFICE_LANG in the office's
# .env, then AUTO: English under WSL / Windows Terminal / a plain console / a pipe, Arabic otherwise.
choose_lang() {
  local v="${OFFICE_LANG:-}" f="${OFFICE_DIR:-$HOME/office}/.env"
  case "$v" in ar|en) printf '%s' "$v"; return ;; esac
  if [ -r "$f" ]; then
    v="$(sed -n 's/^[[:space:]]*OFFICE_LANG[[:space:]]*=[[:space:]]*//p' "$f" | tail -n 1 | tr -d "\"' \r" | tr 'A-Z' 'a-z')"
    case "$v" in ar|en) printf '%s' "$v"; return ;; esac
  fi
  if grep -qi microsoft /proc/version 2>/dev/null || [ -n "${WSL_DISTRO_NAME:-}" ] || [ -n "${WT_SESSION:-}" ]; then printf en; return; fi
  case "${TERM:-}" in ""|linux|dumb) printf en; return ;; esac
  [ -t 1 ] || { printf en; return; }
  printf ar
}
LANG_CHOICE="$(choose_lang)"
export OFFICE_LANG="$LANG_CHOICE"
# msg 'arabic text' 'english text': the one for the chosen language.
msg()  { if [ "$LANG_CHOICE" = ar ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
say()  { printf '%s\n' "$*"; }
warn() { printf '! %s\n' "$*" >&2; }
die()  { printf '%s: %s\n' "$(msg 'خطأ' 'Error')" "$*" >&2; exit 1; }

main() {
  set -eu
  say "$(msg 'اللغة: العربية (للإنجليزية: OFFICE_LANG=en)' 'Language: English (for Arabic: OFFICE_LANG=ar)')"
  local here repo dir os pm
  here=""
  if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; fi
  repo="${OFFICE_REPO:-}"
  if [ -z "$repo" ] && [ -n "$here" ] && [ -f "$here/bin/office" ]; then repo="$here"; fi
  [ -n "$repo" ] || repo="$DEFAULT_REPO"
  [ -n "$repo" ] || die "$(msg 'حدّد عنوان الأداة: OFFICE_REPO=<عنوان git أو مسار> bash install.sh' 'Name the tool address: OFFICE_REPO=<git address or path> bash install.sh')"
  dir="${OFFICE_DIR:-$HOME/office}"

  # 1. the system
  os="$(uname -s)"
  pm=""
  case "$os" in
    Linux)
      if [ -r /etc/os-release ]; then . /etc/os-release; fi
      case " ${ID:-} ${ID_LIKE:-} " in
        *debian*|*ubuntu*) pm=apt ;;
        *) die "$(msg 'توزيعة Linux غير مدعومة في v1 (المدعوم Debian/Ubuntu). المطلوب: git و curl و Node 20 أو أحدث، ثم شغّل هذا السكربت ثانية.' 'This Linux distribution is not supported in v1 (Debian/Ubuntu are). Required: git, curl and Node 20 or newer; then run this script again.')" ;;
      esac
      if grep -qi microsoft /proc/version 2>/dev/null; then say "$(msg 'أنت على ويندوز عبر WSL: سيُفتح المكتب من متصفح ويندوز على العنوان نفسه (localhost).' 'You are on Windows through WSL: the office opens from the Windows browser at the same address (localhost).')"; fi ;;
    Darwin) pm=brew ;;
    *) die "$(msg "نظام غير مدعوم: $os. المدعوم Ubuntu/Debian (وWSL) وmacOS." "Unsupported system: $os. Supported: Ubuntu/Debian (and WSL) and macOS.")" ;;
  esac
  say "$(msg "النظام: $os ($pm)" "System: $os ($pm)")"

  # 2. git, curl, Node 20+
  local missing=""
  command -v git  >/dev/null 2>&1 || missing="$missing git"
  command -v curl >/dev/null 2>&1 || missing="$missing curl"
  if [ -n "$missing" ]; then
    say "$(msg "ينقص:$missing" "Missing:$missing")"
    case "$pm" in
      apt)
        local pkgs="git curl ca-certificates" aptlog; aptlog="$(mktemp)"
        if [ "$(id -u)" = 0 ]; then
          say "$(msg "سأثبّت $pkgs بـ apt (أنت root)." "I will install $pkgs with apt (you are root).")"
          { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $pkgs; } </dev/null >"$aptlog" 2>&1 || { tail -n 20 "$aptlog"; die "$(msg "فشل تثبيت الحزم: $pkgs" "Installing the packages failed: $pkgs")"; }
        elif command -v sudo >/dev/null 2>&1; then
          say "$(msg "سأستخدم sudo لتثبيت الحزم التالية بـ apt: $pkgs" "I will use sudo to install these packages with apt: $pkgs")"
          { sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $pkgs; } </dev/null >"$aptlog" 2>&1 || { tail -n 20 "$aptlog"; die "$(msg "فشل تثبيت الحزم: $pkgs" "Installing the packages failed: $pkgs")"; }
        else
          die "$(msg "لا يوجد sudo وأنت لست root. ثبّت هذه الحزم كـ root ثم أعد التشغيل:  apt-get install -y $pkgs" "sudo is not available and you are not root. Install these packages as root, then run this again:  apt-get install -y $pkgs")"
        fi ;;
      brew)
        say "$(msg 'git على macOS يأتي مع أدوات الأوامر: شغّل  xcode-select --install  ثم أعد تشغيل هذا السكربت.' 'git on macOS comes with the command line tools: run  xcode-select --install  then run this script again.')"; exit 1 ;;
    esac
  fi

  local node_ok=0
  if command -v node >/dev/null 2>&1; then
    local major; major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
    [ "$major" -ge 20 ] 2>/dev/null && node_ok=1
  fi
  if [ "$node_ok" = 0 ]; then
    case "$pm" in
      apt)
        # Official tarball from nodejs.org into the user's own folder: no sudo, no system change.
        local arch; case "$(uname -m)" in x86_64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) die "$(msg "معمارية غير مدعومة: $(uname -m). ثبّت Node 20+ يدوياً." "Unsupported architecture: $(uname -m). Install Node 20+ by hand.")" ;; esac
        local name="node-$NODE_VERSION-linux-$arch" base="https://nodejs.org/dist/$NODE_VERSION" tmp; tmp="$(mktemp -d)"
        say "$(msg "Node 20+ غير موجود: سأنزّل $name من nodejs.org إلى $HOME/.local/share/office-node (بلا sudo)." "Node 20+ was not found: I will download $name from nodejs.org to $HOME/.local/share/office-node (no sudo).")"
        curl -fsSL "$base/$name.tar.gz" -o "$tmp/n.tgz" </dev/null || die "$(msg 'تعذّر تنزيل Node. ثبّت Node 20+ بنفسك (انظر صفحة التنزيل الرسمية nodejs.org) وأعد التشغيل.' 'Could not download Node. Install Node 20+ yourself (see the official download page nodejs.org) and run this again.')"
        curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/sums" </dev/null || die "$(msg 'تعذّر تنزيل ملف التحقق.' 'Could not download the checksum file.')"
        ( cd "$tmp" && grep " $name.tar.gz\$" sums | sed "s| $name.tar.gz| n.tgz|" | sha256sum -c - >/dev/null ) || die "$(msg 'فشل التحقق من سلامة ملف Node.' 'The integrity check of the Node file failed.')"
        mkdir -p "$HOME/.local/share/office-node" "$HOME/.local/bin"
        tar -xzf "$tmp/n.tgz" -C "$HOME/.local/share/office-node" </dev/null
        ln -sf "$HOME/.local/share/office-node/$name/bin/node" "$HOME/.local/bin/node"
        rm -rf "$tmp"
        export PATH="$HOME/.local/bin:$PATH" ;;
      brew)
        if command -v brew >/dev/null 2>&1; then
          say "$(msg 'Node 20+ غير موجود. سأثبّته بـ Homebrew:  brew install node' 'Node 20+ was not found. I will install it with Homebrew:  brew install node')"
          local ans="y"
          if [ -z "${OFFICE_ANSWERS:-}" ] && [ -r /dev/tty ]; then printf "$(msg 'موافق؟' 'OK?') (y/n) [y]: "; read -r ans </dev/tty || ans=y; fi
          case "${ans:-y}" in n*|N*) die "$(msg 'ثبّت Node 20+ ثم أعد التشغيل.' 'Install Node 20+ and run this again.')" ;; esac
          brew install node </dev/null
        else
          die "$(msg 'ثبّت Homebrew (انظر brew.sh) ثم  brew install node  وأعد تشغيل هذا السكربت.' 'Install Homebrew (see brew.sh), then  brew install node  and run this script again.')"
        fi ;;
    esac
  fi
  command -v node >/dev/null 2>&1 || die "$(msg 'Node غير متاح بعد التثبيت.' 'Node is not available after the installation.')"
  say "Node $(node -v)"

  # 3. the kit
  local tag=""
  if [ -d "$dir/.git" ]; then
    say "$(msg "المكتب مثبّت في $dir: أحدّث نسخة الأداة." "The office is installed in $dir: I update the tool copy.")"
    git -C "$dir" fetch --tags --quiet </dev/null || warn "$(msg 'تعذّر جلب التحديثات؛ أكمل بالنسخة الحالية.' 'Could not fetch the updates; continuing with the current copy.')"
  else
    [ ! -e "$dir" ] || [ -z "$(ls -A "$dir" 2>/dev/null)" ] || die "$(msg "المجلد $dir موجود وليس فارغاً وليس مكتباً. اختر OFFICE_DIR آخر." "The folder $dir exists, is not empty and is not an office. Choose another OFFICE_DIR.")"
    say "$(msg "أنسخ الأداة إلى $dir" "Copying the tool to $dir")"
    git clone --quiet "$repo" "$dir" </dev/null || die "$(msg "تعذّر نسخ $repo" "Could not copy $repo")"
    git -C "$dir" fetch --tags --quiet </dev/null 2>/dev/null || true
  fi
  tag="${OFFICE_VERSION:-}"
  [ -n "$tag" ] || tag="$(git -C "$dir" tag --sort=-v:refname 2>/dev/null | head -n 1 || true)"
  if [ -n "$tag" ]; then
    git -C "$dir" -c advice.detachedHead=false checkout --quiet "$tag" </dev/null || die "$(msg "لا يوجد إصدار باسم $tag" "There is no release named $tag")"
    say "$(msg "الإصدار: $tag" "Release: $tag")"
  fi

  # 4. the command
  mkdir -p "$HOME/.local/bin"
  ln -sf "$dir/bin/office" "$HOME/.local/bin/office"
  chmod +x "$dir/bin/office"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *)
    warn "$(msg "المجلد $HOME/.local/bin ليس في PATH. أضف هذا السطر إلى ~/.bashrc (أو ~/.zshrc) ثم افتح الطرفية من جديد:" "The folder $HOME/.local/bin is not in PATH. Add this line to ~/.bashrc (or ~/.zshrc), then open the terminal again:")"
    say '    export PATH="$HOME/.local/bin:$PATH"'
    export PATH="$HOME/.local/bin:$PATH" ;;
  esac

  # 5. setup, start
  if [ -n "${OFFICE_ANSWERS:-}" ]; then
    "$dir/bin/office" setup --answers "$OFFICE_ANSWERS" </dev/null
  elif [ -t 0 ]; then
    "$dir/bin/office" setup
  elif [ -r /dev/tty ] && (: </dev/tty) 2>/dev/null; then
    "$dir/bin/office" setup </dev/tty
  else
    die "$(msg 'لا توجد طرفية للأسئلة. شغّل داخل طرفية، أو مرّر ملف أجوبة:  OFFICE_ANSWERS=ملف.json bash install.sh' 'There is no terminal for the questions. Run inside a terminal, or pass an answers file:  OFFICE_ANSWERS=file.json bash install.sh')"
  fi

  if [ "${OFFICE_NO_START:-}" != 1 ]; then
    "$dir/bin/office" start </dev/null
  else
    say "$(msg 'لم أشغّل المكتب (OFFICE_NO_START=1). للتشغيل:  office start' 'I did not start the office (OFFICE_NO_START=1). To start it:  office start')"
  fi

  say ""
  say "$(msg 'جاهز. الخطوات التالية:' 'Ready. Next steps:')"
  command -v claude >/dev/null 2>&1 || {
    say " - $(msg 'Claude Code غير مثبّت. انظر صفحة التثبيت الرسمية لـ Claude Code. الأمر الشائع (تحقق من الصفحة الرسمية إن لم يعمل):' 'Claude Code is not installed. See the official Claude Code install page. The usual command (check the official page if it does not work):')  curl -fsSL https://claude.ai/install.sh | bash"
    say "   $(msg 'ثم شغّل  claude  مرة واحدة وسجّل الدخول.' 'Then run  claude  once and sign in.')"; }
  if grep -Eq '"id": *"(github|project-)' "$dir/config/office.json" 2>/dev/null; then command -v gh >/dev/null 2>&1 || {
    say " - $(msg 'GitHub CLI (gh) غير مثبّت. انظر صفحة التثبيت الرسمية لـ GitHub CLI (على macOS: brew install gh؛ على Ubuntu/Debian: تعليمات المستودع الرسمي في صفحتهم، تحقق منها إن لم يعمل أمر apt install gh).' 'GitHub CLI (gh) is not installed. See the official GitHub CLI install page (on macOS: brew install gh; on Ubuntu/Debian: the instructions of their official repository, check them if apt install gh does not work).')"
    say "   $(msg 'ثم  gh auth login  (هذا يقرأ مستودعاتك الخاصة أيضاً).' 'Then  gh auth login  (this reads your private repositories too).')"; }
  fi
  say " - $(msg 'للفحص في أي وقت:' 'To check at any time:')  office doctor"
  say " - $(msg 'على سيرفر بلا نطاق: افتح نفقاً من جهازك  ssh -L 4800:127.0.0.1:4800 المستخدم@السيرفر  ثم افتح http://127.0.0.1:4800' 'On a server without a domain: open a tunnel from your machine  ssh -L 4800:127.0.0.1:4800 user@server  then open http://127.0.0.1:4800')"
  say " - $(msg 'بنطاق وHTTPS:  office domain <نطاقك>     ولتشغيل المكتب مع الجهاز:  office autostart on' 'With a domain and HTTPS:  office domain <your-domain>     and to start the office with the machine:  office autostart on')"
}

main "$@"
