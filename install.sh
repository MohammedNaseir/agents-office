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

say()  { printf '%s\n' "$*"; }
warn() { printf '! %s\n' "$*" >&2; }
die()  { printf 'خطأ: %s\n' "$*" >&2; exit 1; }

main() {
  set -eu
  local here repo dir os pm
  here=""
  if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; fi
  repo="${OFFICE_REPO:-}"
  if [ -z "$repo" ] && [ -n "$here" ] && [ -f "$here/bin/office" ]; then repo="$here"; fi
  [ -n "$repo" ] || repo="$DEFAULT_REPO"
  [ -n "$repo" ] || die "حدّد عنوان الأداة: OFFICE_REPO=<عنوان git أو مسار> bash install.sh"
  dir="${OFFICE_DIR:-$HOME/office}"

  # 1. the system
  os="$(uname -s)"
  pm=""
  case "$os" in
    Linux)
      if [ -r /etc/os-release ]; then . /etc/os-release; fi
      case " ${ID:-} ${ID_LIKE:-} " in
        *debian*|*ubuntu*) pm=apt ;;
        *) die "توزيعة Linux غير مدعومة في v1 (المدعوم Debian/Ubuntu). المطلوب: git و curl و Node 20 أو أحدث، ثم شغّل هذا السكربت ثانية." ;;
      esac
      if grep -qi microsoft /proc/version 2>/dev/null; then say "أنت على ويندوز عبر WSL: سيُفتح المكتب من متصفح ويندوز على العنوان نفسه (localhost)."; fi ;;
    Darwin) pm=brew ;;
    *) die "نظام غير مدعوم: $os. المدعوم Ubuntu/Debian (وWSL) وmacOS." ;;
  esac
  say "النظام: $os ($pm)"

  # 2. git, curl, Node 20+
  local missing=""
  command -v git  >/dev/null 2>&1 || missing="$missing git"
  command -v curl >/dev/null 2>&1 || missing="$missing curl"
  if [ -n "$missing" ]; then
    say "ينقص:$missing"
    case "$pm" in
      apt)
        local pkgs="git curl ca-certificates" aptlog; aptlog="$(mktemp)"
        if [ "$(id -u)" = 0 ]; then
          say "سأثبّت $pkgs بـ apt (أنت root)."
          { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $pkgs; } </dev/null >"$aptlog" 2>&1 || { tail -n 20 "$aptlog"; die "فشل تثبيت الحزم: $pkgs"; }
        elif command -v sudo >/dev/null 2>&1; then
          say "سأستخدم sudo لتثبيت الحزم التالية بـ apt: $pkgs"
          { sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $pkgs; } </dev/null >"$aptlog" 2>&1 || { tail -n 20 "$aptlog"; die "فشل تثبيت الحزم: $pkgs"; }
        else
          die "لا يوجد sudo وأنت لست root. ثبّت هذه الحزم كـ root ثم أعد التشغيل:  apt-get install -y $pkgs"
        fi ;;
      brew)
        say "git على macOS يأتي مع أدوات الأوامر: شغّل  xcode-select --install  ثم أعد تشغيل هذا السكربت."; exit 1 ;;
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
        local arch; case "$(uname -m)" in x86_64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) die "معمارية غير مدعومة: $(uname -m). ثبّت Node 20+ يدوياً." ;; esac
        local name="node-$NODE_VERSION-linux-$arch" base="https://nodejs.org/dist/$NODE_VERSION" tmp; tmp="$(mktemp -d)"
        say "Node 20+ غير موجود: سأنزّل $name من nodejs.org إلى $HOME/.local/share/office-node (بلا sudo)."
        curl -fsSL "$base/$name.tar.gz" -o "$tmp/n.tgz" </dev/null || die "تعذّر تنزيل Node. ثبّت Node 20+ بنفسك (انظر صفحة التنزيل الرسمية nodejs.org) وأعد التشغيل."
        curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/sums" </dev/null || die "تعذّر تنزيل ملف التحقق."
        ( cd "$tmp" && grep " $name.tar.gz\$" sums | sed "s| $name.tar.gz| n.tgz|" | sha256sum -c - >/dev/null ) || die "فشل التحقق من سلامة ملف Node."
        mkdir -p "$HOME/.local/share/office-node" "$HOME/.local/bin"
        tar -xzf "$tmp/n.tgz" -C "$HOME/.local/share/office-node" </dev/null
        ln -sf "$HOME/.local/share/office-node/$name/bin/node" "$HOME/.local/bin/node"
        rm -rf "$tmp"
        export PATH="$HOME/.local/bin:$PATH" ;;
      brew)
        if command -v brew >/dev/null 2>&1; then
          say "Node 20+ غير موجود. سأثبّته بـ Homebrew:  brew install node"
          local ans="y"
          if [ -z "${OFFICE_ANSWERS:-}" ] && [ -r /dev/tty ]; then printf 'موافق؟ (y/n) [y]: '; read -r ans </dev/tty || ans=y; fi
          case "${ans:-y}" in n*|N*) die "ثبّت Node 20+ ثم أعد التشغيل." ;; esac
          brew install node </dev/null
        else
          die "ثبّت Homebrew (انظر brew.sh) ثم  brew install node  وأعد تشغيل هذا السكربت."
        fi ;;
    esac
  fi
  command -v node >/dev/null 2>&1 || die "Node غير متاح بعد التثبيت."
  say "Node $(node -v)"

  # 3. the kit
  local tag=""
  if [ -d "$dir/.git" ]; then
    say "المكتب مثبّت في $dir: أحدّث نسخة الأداة."
    git -C "$dir" fetch --tags --quiet </dev/null || warn "تعذّر جلب التحديثات؛ أكمل بالنسخة الحالية."
  else
    [ ! -e "$dir" ] || [ -z "$(ls -A "$dir" 2>/dev/null)" ] || die "المجلد $dir موجود وليس فارغاً وليس مكتباً. اختر OFFICE_DIR آخر."
    say "أنسخ الأداة إلى $dir"
    git clone --quiet "$repo" "$dir" </dev/null || die "تعذّر نسخ $repo"
    git -C "$dir" fetch --tags --quiet </dev/null 2>/dev/null || true
  fi
  tag="${OFFICE_VERSION:-}"
  [ -n "$tag" ] || tag="$(git -C "$dir" tag --sort=-v:refname 2>/dev/null | head -n 1 || true)"
  if [ -n "$tag" ]; then
    git -C "$dir" -c advice.detachedHead=false checkout --quiet "$tag" </dev/null || die "لا يوجد إصدار باسم $tag"
    say "الإصدار: $tag"
  fi

  # 4. the command
  mkdir -p "$HOME/.local/bin"
  ln -sf "$dir/bin/office" "$HOME/.local/bin/office"
  chmod +x "$dir/bin/office"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *)
    warn "المجلد $HOME/.local/bin ليس في PATH. أضف هذا السطر إلى ~/.bashrc (أو ~/.zshrc) ثم افتح الطرفية من جديد:"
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
    die "لا توجد طرفية للأسئلة. شغّل داخل طرفية، أو مرّر ملف أجوبة:  OFFICE_ANSWERS=ملف.json bash install.sh"
  fi

  if [ "${OFFICE_NO_START:-}" != 1 ]; then
    "$dir/bin/office" start </dev/null
  else
    say "لم أشغّل المكتب (OFFICE_NO_START=1). للتشغيل:  office start"
  fi

  say ""
  say "جاهز. الخطوات التالية:"
  command -v claude >/dev/null 2>&1 || {
    say " - Claude Code غير مثبّت. انظر صفحة التثبيت الرسمية لـ Claude Code. الأمر الشائع (تحقق من الصفحة الرسمية إن لم يعمل):  curl -fsSL https://claude.ai/install.sh | bash"
    say "   ثم شغّل  claude  مرة واحدة وسجّل الدخول."; }
  command -v gh >/dev/null 2>&1 || {
    say " - GitHub CLI (gh) غير مثبّت. انظر صفحة التثبيت الرسمية لـ GitHub CLI (على macOS: brew install gh؛ على Ubuntu/Debian: تعليمات المستودع الرسمي في صفحتهم، تحقق منها إن لم يعمل أمر apt install gh)."
    say "   ثم  gh auth login  (هذا يقرأ مستودعاتك الخاصة أيضاً)."; }
  say " - للفحص في أي وقت:  office doctor"
  say " - على سيرفر بلا نطاق: افتح نفقاً من جهازك  ssh -L 4800:127.0.0.1:4800 المستخدم@السيرفر  ثم افتح http://127.0.0.1:4800"
  say " - بنطاق وHTTPS:  office domain <نطاقك>     ولتشغيل المكتب مع الجهاز:  office autostart on"
}

main "$@"
