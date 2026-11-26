'use strict';
// Every text a person reads in a terminal, in Arabic and English: { key: { ar, en } }.
// {name} is filled in by t(key, { name }) (bin/i18n.js). Texts that are also shown on the web page
// (agent and role names, alerts, run errors) are NOT here: they stay Arabic.
const rows = {
  // ---- general ----
  sep: ['، ', ', '],
  error: ['خطأ: {msg}', 'Error: {msg}'],
  'lang.hint.ar': ['اللغة: العربية (للإنجليزية: OFFICE_LANG=en)', 'Language: Arabic (for English: OFFICE_LANG=en)'],
  'lang.hint.en': ['اللغة: الإنجليزية (للعربية: OFFICE_LANG=ar)', 'Language: English (for Arabic: OFFICE_LANG=ar)'],
  'lang.now': ['اللغة الحالية: {lang} ({how})', 'Current language: {lang} ({how})'],
  'lang.name.ar': ['العربية', 'Arabic'],
  'lang.name.en': ['الإنجليزية', 'English'],
  'lang.how.env': ['من المتغير OFFICE_LANG', 'from the OFFICE_LANG variable'],
  'lang.how.file': ['من ملف .env', 'from the .env file'],
  'lang.how.auto': ['تلقائي', 'automatic'],
  'lang.usage': ['الاستعمال: office lang [ar|en|auto]', 'Usage: office lang [ar|en|auto]'],
  'lang.saved': ['انحفظت اللغة: {lang}.', 'Language saved: {lang}.'],
  'lang.savedAuto': ['أُزيل اختيار اللغة: صارت تلقائية.', 'Language choice removed: now automatic.'],
  'lang.envOverrides': ['تنبيه: المتغير OFFICE_LANG في هذه الطرفية يغلب المحفوظ.', 'Note: the OFFICE_LANG variable in this terminal overrides the saved choice.'],
  experimental: ['تجريبي', 'experimental'],

  // ---- bin/office: helpers ----
  'o.cfgBad': ['ملف الإعداد غير صالح ({file}): {err}', 'The config file is not valid ({file}): {err}'],
  'o.noSudoRoot': ['لا يوجد sudo ولست root. شغّل هذا الأمر كـ root:\n  {cmd}', 'sudo is not available and you are not root. Run this command as root:\n  {cmd}'],
  'o.useSudo': ['سأستخدم sudo من أجل: {why}', 'I will use sudo for: {why}'],
  'o.dryFile': ['# الملف {file}:\n{content}', '# File {file}:\n{content}'],
  'o.noWrite': ['لا أستطيع الكتابة في {file} ولا يوجد sudo.', 'Cannot write to {file} and sudo is not available.'],
  'o.why.unit': ['{action} خدمة {unit}', '{action} the {unit} service'],
  'o.why.launchd': ['كتابة ملف launchd', 'write the launchd file'],
  'o.why.systemd': ['كتابة خدمة systemd', 'write the systemd service'],
  'o.why.enable': ['تفعيل الخدمة', 'enable the service'],
  'o.why.userUnit': ['كتابة خدمة المستخدم', 'write the user service'],
  'o.why.linger': ['إبقاء المكتب شغالاً بعد إغلاق الجلسة (enable-linger)', 'keep the office running after you log out (enable-linger)'],
  'o.why.disable': ['إيقاف الخدمة', 'stop the service'],
  'o.why.caddyInstall': ['تثبيت Caddy', 'install Caddy'],
  'o.why.caddyWrite': ['كتابة إعداد Caddy', 'write the Caddy config'],
  'o.why.caddyEnable': ['تفعيل Caddy', 'enable Caddy'],

  // ---- bin/office: serve, start, stop, status ----
  'o.notSetup': ['المكتب غير معدّ: شغّل office setup أولاً.', 'The office is not set up: run office setup first.'],
  'o.alreadyRunning': ['المكتب يعمل أصلاً (pid {pid}).', 'The office is already running (pid {pid}).'],
  'o.lanWarn': ['تنبيه: المكتب سيكون متاحاً لكل من على شبكتك المحلية، والاتصال غير مشفّر (http). استخدمه في البيت فقط، وعلى الإنترنت استخدم office domain.', 'Warning: the office will be open to everyone on your local network, and the connection is not encrypted (http). Use it at home only; on the internet use office domain.'],
  'o.lanNote': ['ملاحظة: مع التشغيل التلقائي ضع OFFICE_BIND=0.0.0.0 في ملف .env ليبقى بعد إعادة التشغيل.', 'Note: with autostart, put OFFICE_BIND=0.0.0.0 in the .env file so it stays after a restart.'],
  'o.isRunning': ['المكتب يعمل: {addr}', 'The office is running: {addr}'],
  'o.starting': ['المكتب قيد البدء...', 'The office is starting...'],
  'o.startingUnit': ['أبدأ المكتب عبر خدمة التشغيل التلقائي...', 'Starting the office through the autostart service...'],
  'o.unitFail': ['تعذّر تشغيل الخدمة. جرّب office autostart off ثم office start.', 'Could not start the service. Try office autostart off, then office start.'],
  'o.pageTimeout': ['لم تُجب الصفحة خلال 25 ثانية. انظر logs/serve.log و logs/web.log (office logs web).', 'The page did not answer within 25 seconds. See logs/serve.log and logs/web.log (office logs web).'],
  'o.started': ['المكتب شغّال: {addr}', 'The office is up: {addr}'],
  'o.stopped': ['أُوقف المكتب.', 'The office is stopped.'],
  'o.notUp': ['المكتب غير شغّال.', 'The office is not running.'],
  'o.st.pageUp': ['الصفحة: تعمل', 'Page: running'],
  'o.st.pageDown': ['الصفحة: متوقفة', 'Page: stopped'],
  'o.st.schedUp': ['المجدول: يعمل', 'Scheduler: running'],
  'o.st.schedDown': ['المجدول: متوقف', 'Scheduler: stopped'],
  'o.st.autoOn': ['التشغيل التلقائي: مفعّل ({kind})', 'Autostart: on ({kind})'],
  'o.st.autoOff': ['التشغيل التلقائي: غير مفعّل', 'Autostart: off'],
  'o.st.agents': ['الموظفون: {list}', 'Agents: {list}'],
  'o.st.address': ['العنوان: {addr}', 'Address: {addr}'],
  'o.st.lan': ['من أجهزة شبكتك المحلية (غير مشفّر): {list}', 'From devices on your local network (not encrypted): {list}'],
  'o.st.lanFallback': ['عنوان هذا الجهاز على الشبكة والمنفذ نفسه', "this machine's address on the network, same port"],

  // ---- bin/office: engine ----
  'o.eng.agents': ['الوكلاء: {list}', 'Agents: {list}'],
  'o.eng.none': ['لا وكلاء عليه', 'no agents on it'],
  'o.eng.footer': ['\nالمحرّك الافتراضي للمكتب: {engine}  (* في القائمة).  تغييره: office engine <claude|codex|gemini> [--agent <موظف>] [--force]', '\nThe office default engine: {engine}  (* in the list).  To change it: office engine <claude|codex|gemini> [--agent <agent>] [--force]'],
  'o.eng.usage': ['الاستعمال: office engine [claude|codex|gemini] [--agent <موظف>] [--force]  |  office engine default --agent <موظف>', 'Usage: office engine [claude|codex|gemini] [--agent <agent>] [--force]  |  office engine default --agent <agent>'],
  'o.eng.defaultNeedsAgent': ['default يخص موظفاً: office engine default --agent <موظف>', 'default applies to one agent: office engine default --agent <agent>'],
  'o.eng.noAgent': ['لا يوجد موظف باسم {agent}', 'There is no agent named {agent}'],
  'o.eng.noModel': ['{agent} لا يستدعي نموذجاً، فلا محرّك له.', '{agent} does not call a model, so it has no engine.'],
  'o.eng.notInstalled': ['{label} غير مثبّت على هذا الجهاز (الأمر {name} غير موجود). ثبّته أولاً، أو اكتب --force لتعيينه مع ذلك.', '{label} is not installed on this machine (the command {name} was not found). Install it first, or add --force to set it anyway.'],
  'o.eng.notSignedIn': ['{label} غير مسجّل الدخول. سجّل الدخول أولاً، أو اكتب --force لتعيينه مع ذلك.', '{label} is not signed in. Sign in first, or add --force to set it anyway.'],
  'o.eng.agentBack': ['{agent}: عاد إلى محرّك المكتب ({engine}).', '{agent} is back on the office engine ({engine}).'],
  'o.eng.agentNow': ['{agent} يعمل الآن على {label}.', '{agent} now runs on {label}.'],
  'o.eng.officeNow': ['المكتب كله (الموظفون بلا اختيار خاص) يعمل الآن على {label}.', 'The whole office (agents with no choice of their own) now runs on {label}.'],

  // ---- bin/office: doctor ----
  'o.d.nodeOld': ['Node {v} قديم', 'Node {v} is too old'],
  'o.d.nodeHint': ['المطلوب Node 20 أو أحدث.', 'Node 20 or newer is required.'],
  'o.d.noClaude': ['Claude Code غير موجود في PATH', 'Claude Code was not found in PATH'],
  'o.d.claudeHint': ['ثبّته من صفحة التثبيت الرسمية لـ Claude Code ثم شغّل claude مرة وسجّل الدخول.', 'Install it from the official Claude Code install page, then run claude once and sign in.'],
  'o.d.claudeOk': ['Claude Code موجود', 'Claude Code found'],
  'o.d.claudeIn': ['Claude Code مسجّل الدخول', 'Claude Code is signed in'],
  'o.d.claudeUnsure': ['لم أتأكد من تسجيل الدخول في Claude Code', 'Could not confirm that Claude Code is signed in'],
  'o.d.claudeUnsureHint': ['شغّل claude مرة واحدة وسجّل الدخول إن لم تفعل.', 'Run claude once and sign in if you have not.'],
  'o.d.codexInstall': ['ثبّته من صفحة Codex CLI الرسمية (OpenAI) ثم شغّل: codex login', 'Install it from the official Codex CLI page (OpenAI), then run: codex login'],
  'o.d.codexLogin': ['شغّل: codex login', 'Run: codex login'],
  'o.d.geminiInstall': ['ثبّته من صفحة Gemini CLI الرسمية (Google) ثم شغّل gemini مرة وسجّل الدخول', 'Install it from the official Gemini CLI page (Google), then run gemini once and sign in'],
  'o.d.geminiLogin': ['شغّل الأمر gemini مرة واحدة وسجّل الدخول', 'Run the gemini command once and sign in'],
  'o.d.noPath': ['{title} غير موجود في PATH', '{title} was not found in PATH'],
  'o.d.found': ['{title} موجود{ver}', '{title} found{ver}'],
  'o.d.signedIn': ['{title} مسجّل الدخول', '{title} is signed in'],
  'o.d.notSignedIn': ['{title} غير مسجّل الدخول', '{title} is not signed in'],
  'o.d.unsure': ['لم أتأكد من تسجيل الدخول في {title}', 'Could not confirm that {title} is signed in'],
  'o.d.noGh': ['GitHub CLI (gh) غير موجود', 'GitHub CLI (gh) was not found'],
  'o.d.ghHint': ['ثبّته من صفحة التثبيت الرسمية لـ GitHub CLI ثم شغّل gh auth login.', 'Install it from the official GitHub CLI page, then run gh auth login.'],
  'o.d.ghNotIn': ['gh غير مسجّل الدخول', 'gh is not signed in'],
  'o.d.ghLogin': ['شغّل gh auth login.', 'Run gh auth login.'],
  'o.d.ghIn': ['gh مسجّل الدخول', 'gh is signed in'],
  'o.d.gitLinked': ['git مربوط بتسجيل دخول gh (للمستودعات الخاصة)', 'git is linked to the gh sign-in (for private repositories)'],
  'o.d.noConfig': ['لا يوجد config/office.json', 'config/office.json does not exist'],
  'o.d.runSetup': ['شغّل office setup.', 'Run office setup.'],
  'o.d.dupIds': ['معرّفات الموظفين مكررة', 'duplicate agent ids'],
  'o.d.missingInstr': ['تعليمات ناقصة: {list} (office setup)', 'missing instructions: {list} (office setup)'],
  'o.d.cfgOk': ['الإعداد سليم ({n} موظفين)', 'The configuration is valid ({n} agents)'],
  'o.d.cfgBad': ['الإعداد غير سليم: {err}', 'The configuration is not valid: {err}'],
  'o.d.authOk': ['كلمة سر الصفحة موجودة', 'The page password is set'],
  'o.d.authNo': ['لا توجد كلمة سر للصفحة', 'There is no page password'],
  'o.d.authHint': ['شغّل office password.', 'Run office password.'],
  'o.d.portOffice': ['المنفذ {port} تشغله صفحة المكتب', 'Port {port} is used by the office page'],
  'o.d.portFree': ['المنفذ {port} فارغ', 'Port {port} is free'],
  'o.d.portBusy': ['المنفذ {port} مشغول ببرنامج آخر', 'Port {port} is used by another program'],
  'o.d.portHint': ['غيّر OFFICE_PORT في ملف .env.', 'Change OFFICE_PORT in the .env file.'],
  'o.d.modelHint': ['تحقق من اتصال الإنترنت ثم أعد: office doctor', 'Check your internet connection, then run office doctor again.'],
  'o.d.modelOk': ['مجسّم الشخصيات موجود', 'The character model is in place'],
  'o.d.schedOk': ['المجدول يعمل', 'The scheduler is running'],
  'o.d.schedNo': ['المجدول متوقف', 'The scheduler is stopped'],
  'o.d.pageOk': ['الصفحة تعمل', 'The page is running'],
  'o.d.pageNo': ['الصفحة متوقفة', 'The page is stopped'],
  'o.d.agentOff': ['  {id}: موقوف', '  {id}: disabled'],
  'o.d.agentFailed': ['{id}: آخر تشغيل فشل ({when}): {err}', '{id}: the last run failed ({when}): {err}'],
  'o.d.agentLast': ['  {id}: آخر تشغيل {when} ({status})', '  {id}: last run {when} ({status})'],
  'o.d.agentNever': ['  {id}: لم يعمل بعد', '  {id}: has not run yet'],
  'o.d.diskOk': ['المساحة الحرة {gb} GB', 'Free disk space {gb} GB'],
  'o.d.diskLow': ['المساحة الحرة قليلة: {gb} GB', 'Free disk space is low: {gb} GB'],
  'o.d.problems': ['\n{n} مشكلة تحتاج حلاً.', '\n{n} problem(s) to fix.'],
  'o.d.allOk': ['\nكل شيء سليم.', '\nEverything is fine.'],

  // ---- bin/office: run, logs ----
  'o.run.usage': ['الاستعمال: office run <agent>', 'Usage: office run <agent>'],
  'o.run.noAgent': ['لا يوجد موظف باسم {id}. الموجودون: {list}', 'There is no agent named {id}. The agents are: {list}'],
  'o.run.busy': ['{id} يعمل الآن: انتظر حتى ينتهي.', '{id} is running now: wait until it finishes.'],
  'o.logs.none': ['لا يوجد سجل {file}', 'There is no log {file}'],

  // ---- bin/office: autostart ----
  'o.as.usage': ['الاستعمال: office autostart on|off [--dry-run]', 'Usage: office autostart on|off [--dry-run]'],
  'o.as.launchdFail': ['تعذّر تحميل وكيل launchd.', 'Could not load the launchd agent.'],
  'o.as.dryNone': ['تجريبي: لم يُكتب شيء.', 'Dry run: nothing was written.'],
  'o.as.launchdOn': ['فُعّل التشغيل التلقائي (launchd). المكتب يبدأ مع تسجيل دخولك.', 'Autostart is on (launchd). The office starts when you log in.'],
  'o.as.off': ['أُوقف التشغيل التلقائي.', 'Autostart is off.'],
  'o.as.noSystemdDry': ['ملاحظة: هذا الجهاز بلا systemd، فالتنفيذ الفعلي سيفشل هنا؛ هذا ما كان سيُكتب:', 'Note: this machine has no systemd, so a real run would fail here; this is what would be written:'],
  'o.as.noSystemd': ['هذا الجهاز بلا systemd (يحدث في WSL القديم). فعّل systemd في WSL (ملف /etc/wsl.conf: [boot] systemd=true ثم wsl --shutdown من ويندوز)، أو شغّل المكتب يدوياً بـ office start.', 'This machine has no systemd (it happens in older WSL). Enable systemd in WSL (file /etc/wsl.conf: [boot] systemd=true, then wsl --shutdown from Windows), or start the office by hand with office start.'],
  'o.as.cmdFail': ['فشل الأمر.', 'The command failed.'],
  'o.as.systemOn': ['فُعّل التشغيل التلقائي (خدمة نظام باسم {unit}).', 'Autostart is on (a system service named {unit}).'],
  'o.as.userFail': ['فشل الأمر (هل جلسة systemd للمستخدم متاحة؟).', 'The command failed (is the systemd user session available?).'],
  'o.as.noLinger': ['تنبيه: لم يُفعَّل enable-linger؛ المكتب سيتوقف عند خروجك. شغّل: sudo loginctl enable-linger {user}', 'Warning: enable-linger was not enabled; the office will stop when you log out. Run: sudo loginctl enable-linger {user}'],
  'o.as.userOn': ['فُعّل التشغيل التلقائي (خدمة مستخدم باسم {unit}).', 'Autostart is on (a user service named {unit}).'],

  // ---- bin/office: domain ----
  'o.dom.usage': ['الاستعمال: office domain <النطاق>   مثل office.example.com', 'Usage: office domain <domain>   for example office.example.com'],
  'o.dom.linuxOnly': ['office domain للسيرفر على Linux فقط. على جهازك استخدم office start (أو نفق SSH).', 'office domain is for Linux servers only. On your own machine use office start (or an SSH tunnel).'],
  'o.dom.plan': ['سأضبط Caddy ليخدم https://{name} ويحوّل إلى الصفحة على المنفذ {port}. تأكد أن سجل DNS للنطاق يشير إلى هذا السيرفر وأن المنفذين 80 و443 مفتوحان.', 'I will set up Caddy to serve https://{name} and forward to the page on port {port}. Make sure the DNS record of the domain points to this server and that ports 80 and 443 are open.'],
  'o.dom.noCaddy': ['Caddy غير مثبّت: سأثبّته من مستودع التوزيعة. إن فشل فانظر صفحة التثبيت الرسمية لـ Caddy.', 'Caddy is not installed: I will install it from the distribution repository. If that fails, see the official Caddy install page.'],
  'o.dom.installFail': ['تعذّر تثبيت Caddy.', 'Could not install Caddy.'],
  'o.dom.cmdFail': ['فشل الأمر: {cmd}', 'The command failed: {cmd}'],
  'o.dom.dryNone': ['تجريبي: لم يُغيَّر شيء.', 'Dry run: nothing was changed.'],
  'o.dom.done': ['تم. افتح https://{name} (الشهادة تُصدر تلقائياً خلال لحظات).', 'Done. Open https://{name} (the certificate is issued automatically within moments).'],

  // ---- bin/office: backup, update, uninstall ----
  'o.bk.noGit': ['git غير مثبّت.', 'git is not installed.'],
  'o.bk.initFail': ['تعذّر إنشاء مستودع النسخ.', 'Could not create the backup repository.'],
  'o.bk.same': ['لا تغييرات منذ آخر نسخة.', 'No changes since the last backup.'],
  'o.bk.fail': ['فشل حفظ النسخة: {err}', 'Saving the backup failed: {err}'],
  'o.bk.done': ['تم حفظ نسخة في {dir}. (بلا كلمة السر ولا ملف .env.)', 'Backup saved in {dir}. (Without the password and the .env file.)'],
  'o.v.notGit': ['هذا المجلد ليس نسخة git.', 'This folder is not a git copy.'],
  'o.v.none': ['لا توجد إصدارات منشورة بعد.', 'No releases have been published yet.'],
  'o.v.head': ['الإصدارات (الأحدث أولاً):', 'Releases (newest first):'],
  'o.v.on': ['\nأنت على: {here}', '\nYou are on: {here}'],
  'o.v.between': ['نسخة بين الإصدارات ({v})', 'a version between releases ({v})'],
  'o.v.hint': ['للانتقال إلى إصدار بعينه:  office update <الإصدار>     وللأحدث:  office update', 'To move to a given release:  office update <release>     and to the newest:  office update'],
  'o.u.notGit': ['هذا المجلد ليس نسخة git: لا أستطيع التحديث.', 'This folder is not a git copy: I cannot update.'],
  'o.u.dirty': ['في المجلد تعديلات محلية على ملفات الأداة، لن أحدّث فوقها:\n{list}', 'The folder has local changes to the tool files; I will not update over them:\n{list}'],
  'o.u.fetchFail': ['فشل جلب الإصدارات: {err}', 'Fetching the releases failed: {err}'],
  'o.u.noTag': ['لا يوجد إصدار باسم {name}. الإصدارات المتاحة:  office versions', 'There is no release named {name}. Available releases:  office versions'],
  'o.u.noTags': ['لا توجد إصدارات (tags) في المستودع.', 'The repository has no releases (tags).'],
  'o.u.fail': ['فشل التحديث: {err}', 'The update failed: {err}'],
  'o.u.alreadyThis': ['أنت على هذا الإصدار أصلاً.', 'You are already on this release.'],
  'o.u.alreadyLatest': ['أنت على آخر إصدار.', 'You are already on the latest release.'],
  'o.u.moved': ['تم الانتقال إلى الإصدار {v}.', 'Moved to release {v}.'],
  'o.u.updated': ['تم التحديث إلى الإصدار {v}.', 'Updated to release {v}.'],
  'o.u.restart': ['أعيد التشغيل...', 'Restarting...'],
  'o.un.link': ['أُزيل الرابط {link}', 'Removed the link {link}'],
  'o.un.done': ['أُوقف المكتب وأُزيل التشغيل التلقائي. المجلد باقٍ كما هو: {root}', 'The office is stopped and autostart is removed. The folder stays as it is: {root}'],

  // ---- bin/office: main ----
  'o.modelMissing': ['! {problem}\n    الصفحة تعمل لكن بلا شخصيات. أعد المحاولة لاحقاً: office doctor', '! {problem}\n    The page works but without the characters. Try again later: office doctor'],
  'o.pw.new': ['كلمة السر الجديدة (12 حرفاً أو أكثر)', 'New password (12 characters or more)'],
  'o.pw.again': ['أعد كتابتها', 'Type it again'],
  'o.pw.short': ['قصيرة: 12 حرفاً على الأقل.', 'Too short: 12 characters at least.'],
  'o.pw.mismatch': ['غير متطابقتين.', 'They do not match.'],
  'o.pw.saved': ['انحفظت كلمة السر (تسري فوراً).', 'The password is saved (it applies at once).'],
  'o.add.usage': ['الاستعمال: office add project | programming | team | brand', 'Usage: office add project | programming | team | brand'],
  'o.add.programming': ['أُضيف قسم البرمجة (متابع GitHub ومشاريعك إن أضفتها).', 'The programming department was added (the GitHub follower and your projects, if you added any).'],
  'o.rm.programming': ['أُزيل قسم البرمجة (متابع GitHub وكل المشاريع؛ مجلداتهم وتقاريرهم ونسخهم باقية).', 'The programming department was removed (the GitHub follower and every project; their folders, reports and mirrors stay).'],
  'o.d.noProgramming': ['قسم البرمجة غير مُعدّ (لا GitHub ولا مشاريع): لا حاجة لـ gh.', 'The programming department is not set up (no GitHub, no projects): gh is not needed.'],
  'o.add.project': ['أُضيف المشروع «{name}» (project-{id}).', 'Project "{name}" added (project-{id}).'],
  'o.add.team': ['أُضيف قسم التسويق والتصميم (سبعة موظفين، مجلدهم المشترك workspace/_teams/content).', 'The marketing and design team was added (seven agents, shared folder workspace/_teams/content).'],
  'o.add.brand': ['أُضيف البراند «{name}» (مجلده workspace/_teams/content/{id}؛ أكمل brand.md بنفسك).', 'Brand "{name}" added (its folder is workspace/_teams/content/{id}; complete brand.md yourself).'],
  'o.add.startHint': ['شغّل office start لتراه.', 'Run office start to see it.'],
  'o.rm.team': ['أُزيل قسم التسويق والتصميم (المجلد المشترك وتقاريرهم باقية).', 'The marketing and design team was removed (the shared folder and their reports stay).'],
  'o.rm.usage': ['الاستعمال: office remove project <معرّف> | office remove programming | office remove team', 'Usage: office remove project <id> | office remove programming | office remove team'],
  'o.rm.project': ['أُزيل المشروع {id} (مجلداته وتقاريره باقية).', 'Project {id} was removed (its folders and reports stay).'],
  'o.plan.now': ['الخطة الآن: {label}', 'The plan is now: {label}'],
  'o.unknown': ['أمر غير معروف: {cmd}\n', 'Unknown command: {cmd}\n'],
  'o.help': [`office — مكتب الوكلاء

  office setup [--answers ملف.json]   الأسئلة الأولى (وللتشغيل بلا أسئلة: ملف أجوبة)
  office start [--lan] | stop | restart | status
  office doctor                       يفحص الجهاز والإعداد
  office run <موظف> [--orders]        يشغّل موظفاً الآن أمامك
  office logs [موظف|scheduler|web]    يعرض السجل ويتابعه (--no-follow بدون متابعة، -n 100)
  office password                     كلمة سر الصفحة
  office add project [--answers ملف]  يضيف مشروعاً وموظفاً له
  office remove project <معرّف>
  office add programming [--answers ملف]  يضيف قسم البرمجة (متابع GitHub ومشاريعك)
  office remove programming          يزيل قسم البرمجة (مجلداته باقية)
  office add team [--answers ملف]     يضيف قسم التسويق والتصميم (سبعة موظفين يعملون بالنص فقط)
  office add brand [--answers ملف]    يضيف براند آخر للقسم
  office remove team                  يزيل موظفي القسم (مجلدهم المشترك باقٍ)
  office plan economy|standard        الخطة (التكلفة والمواعيد)
  office engine                       الحسابات الثلاثة (Claude وCodex وGemini): المثبّت والمسجّل ومن يستعمل كلاً منها
  office engine <اسم> [--agent <موظف>] [--force]   يختار الحساب للمكتب كله أو لموظف (default --agent <موظف> يعيده للافتراضي)
  office domain <نطاق> [--dry-run]    HTTPS عبر Caddy (سيرفر Linux)
  office autostart on|off [--dry-run] التشغيل مع الجهاز
  office backup                       نسخة محلية (بلا أسرار)
  office update [الإصدار]            يحدّث إلى أحدث إصدار، أو ينتقل إلى إصدار بعينه (office versions يعرضها)
  office versions                     الإصدارات المنشورة والإصدار الحالي
  office lang [ar|en|auto]            لغة الطرفية: تعرضها أو تحفظها (OFFICE_LANG)
  office uninstall                    يوقف ويزيل التشغيل التلقائي ويترك المجلد
  office version | help
`, `office - the agents office

  office setup [--answers file.json]  the first questions (unattended: an answers file)
  office start [--lan] | stop | restart | status
  office doctor                       checks the machine and the setup
  office run <agent> [--orders]       runs an agent now, in front of you
  office logs [agent|scheduler|web]   shows the log and follows it (--no-follow to stop following, -n 100)
  office password                     the page password
  office add project [--answers file] adds a project and an agent for it
  office remove project <id>
  office add programming [--answers file]  adds the programming department (GitHub follower and your projects)
  office remove programming           removes the programming department (its folders stay)
  office add team [--answers file]    adds the marketing and design team (seven text-only agents)
  office add brand [--answers file]   adds another brand to the team
  office remove team                  removes the team's agents (their shared folder stays)
  office plan economy|standard        the plan (cost and schedules)
  office engine                       the three accounts (Claude, Codex, Gemini): installed, signed in, and who uses each
  office engine <name> [--agent <agent>] [--force]   picks the account for the whole office or one agent (default --agent <agent> resets it)
  office domain <domain> [--dry-run]  HTTPS through Caddy (Linux server)
  office autostart on|off [--dry-run] start with the machine
  office backup                       a local backup (no secrets)
  office update [release]             updates to the newest release, or moves to a given one (office versions lists them)
  office versions                     the published releases and the current one
  office lang [ar|en|auto]            the terminal language: shows or saves it (OFFICE_LANG)
  office uninstall                    stops, removes autostart, leaves the folder
  office version | help
`],

  // ---- bin/setup.js ----
  'setup.yesno': ['نعم/لا', 'yes/no'],
  'setup.noyes': ['لا/نعم', 'no/yes'],
  'setup.state.none': ['غير مثبّت', 'not installed'],
  'setup.state.in': ['مثبّت ومسجّل', 'installed and signed in'],
  'setup.state.out': ['مثبّت وغير مسجّل', 'installed, not signed in'],
  'setup.state.ok': ['مثبّت', 'installed'],
  'setup.plan.economy': ['اقتصادي: المدير مرة في اليوم، متابع GitHub كل 3 ساعات بنموذج haiku (الأرخص)', 'economy: the manager once a day, the GitHub follower every 3 hours with the haiku model (cheapest)'],
  'setup.plan.standard': ['عادي: المدير مرتين في اليوم، متابع GitHub كل ساعة، الكل بنموذج sonnet (أغلى)', 'standard: the manager twice a day, the GitHub follower every hour, everyone on the sonnet model (more expensive)'],
  'setup.err.projectName': ['اسم المشروع مطلوب', 'The project name is required'],
  'setup.err.projectId': ['معرّف المشروع "{id}" غير صالح: أحرف إنجليزية صغيرة وأرقام وشرطات فقط (حقل id)', 'The project id "{id}" is not valid: lowercase English letters, digits and dashes only (field id)'],
  'setup.err.projectExists': ['المشروع "{id}" موجود', 'The project "{id}" already exists'],
  'setup.err.repo': ['مستودع غير صالح "{repo}": الشكل owner/repo', 'Invalid repository "{repo}": the form is owner/repo'],
  'setup.err.brandName': ['اسم البراند مطلوب', 'The brand name is required'],
  'setup.err.brandId': ['معرّف البراند "{id}" غير صالح: أحرف إنجليزية صغيرة وأرقام وشرطات فقط (حقل id)', 'The brand id "{id}" is not valid: lowercase English letters, digits and dashes only (field id)'],
  'setup.err.brandExists': ['البراند "{id}" موجود', 'The brand "{id}" already exists'],
  'setup.q.projectName': ['اسم المشروع', 'Project name'],
  'setup.q.repos': ['مستودعات المشروع على GitHub (owner/repo، افصل بفاصلة؛ يمكن تركها فارغة)', 'The project repositories on GitHub (owner/repo, separated by commas; may be left empty)'],
  'setup.badRepo': ['المستودع "{repo}" بشكل غير صحيح (owner/repo): أعد المحاولة.', 'The repository "{repo}" is not in the right form (owner/repo): try again.'],
  'setup.q.projectPerson': ['اسم الموظف الذي يتابع المشروع', 'Name of the agent who follows the project'],
  'setup.q.brandName': ['اسم البراند', 'Brand name'],
  'setup.q.brandAbout': ['وصف البراند وجمهوره في سطر واحد', 'The brand and its audience in one line'],
  'setup.q.platforms': ['منصات النشر (افصل بفاصلة، مثل instagram, tiktok)', 'Publishing platforms (separated by commas, e.g. instagram, tiktok)'],
  'setup.q.person': ['اسم {title}', 'Name of the {title}'],
  'setup.title.marketing': ['مدير التسويق', 'marketing manager'],
  'setup.title.writer': ['كاتب المحتوى', 'content writer'],
  'setup.title.social': ['مسؤول السوشال', 'social media officer'],
  'setup.title.analyst': ['محلل التسويق', 'marketing analyst'],
  'setup.title.design': ['مدير التصميم', 'design manager'],
  'setup.title.designer': ['المصمم', 'designer'],
  'setup.title.editor': ['المونتير', 'video editor'],
  'setup.engines.head': ['الحسابات التي تُشغَّل عليها الوكلاء:\n{list}', 'The accounts the agents run on:\n{list}'],
  'setup.q.engine': ['على أي حساب تريد تشغيل الوكلاء؟', 'Which account should the agents run on?'],
  'setup.engines.bad': ['اكتب claude أو codex أو gemini.', 'Type claude, codex or gemini.'],
  'setup.err.answersFile': ['ملف الأجوبة غير موجود أو ليس JSON: {file}', 'The answers file does not exist or is not JSON: {file}'],
  'setup.err.json': ['ملف الأجوبة {file} ليس JSON صحيحاً (قرب السطر {line}). انتبه للاقتباس "" وللفواصل بين الحقول.', 'The answers file {file} is not valid JSON (near line {line}). Check the quotes "" and the commas between fields.'],
  'setup.err.jsonNoLine': ['ملف الأجوبة {file} ليس JSON صحيحاً. انتبه للاقتباس "" وللفواصل بين الحقول.', 'The answers file {file} is not valid JSON. Check the quotes "" and the commas between fields.'],
  'setup.err.ownerPlaceholder': ['حقل owner في ملف الأجوبة ناقص أو ما زال YOUR_NAME: اكتب اسمك.', 'The field owner in the answers file is missing or still YOUR_NAME: write your name.'],
  'setup.err.planValue': ['الخطة "{plan}" غير معروفة. الحقل plan اسم خطة الأسعار لا وصف المكتب، وقيمه economy أو standard.\n  economy — {economy}\n  standard — {standard}', 'The plan "{plan}" is not known. The plan field is the cost plan, not a description of the office; the values are economy or standard.\n  economy - {economy}\n  standard - {standard}'],
  'setup.err.repoPlaceholder': ['المستودع "{repo}" ما زال نصاً نموذجياً: استبدله باسم مستودعك (owner/repo) أو اكتب "repos": [].', 'The repository "{repo}" is still a placeholder: replace it with your repository (owner/repo) or write "repos": [].'],
  'setup.err.owner': ['حقل owner (اسم صاحب المكتب) مطلوب في ملف الأجوبة', 'The field owner (the office owner name) is required in the answers file'],
  'setup.err.engineField': ['حقل engine غير معروف: {engine} (claude أو codex أو gemini)', 'Unknown engine field: {engine} (the values are claude, codex or gemini)'],
  'setup.err.needBrand': ['القسم يحتاج براند: حقل brand في ملف الأجوبة (name وid وabout وplatforms)', 'The team needs a brand: the field brand in the answers file (name, id, about and platforms)'],
  'setup.welcomeAgain': ['إعداد المكتب من جديد: القيم الحالية بين الأقواس، اضغط Enter لإبقائها.\n', 'Setting up the office again: the current values are in brackets, press Enter to keep them.\n'],
  'setup.welcome': ['أهلاً بك. بضعة أسئلة ويصير مكتبك جاهزاً. القيمة بين الأقواس هي الافتراضية: اضغط Enter لقبولها.\n', 'Welcome. A few questions and your office is ready. The value in brackets is the default: press Enter to accept it.\n'],
  'setup.q.owner': ['اسمك (صاحب المكتب)', 'Your name (the office owner)'],
  'setup.q.nameRequired': ['الاسم مطلوب', 'The name is required'],
  'setup.q.timezone': ['المنطقة الزمنية', 'Time zone'],
  'setup.badTimezone': ['منطقة زمنية غير معروفة (مثل Asia/Riyadh).', 'Unknown time zone (for example Asia/Riyadh).'],
  'setup.plans.head': ['الخطط:\n  economy — {economy}\n  standard — {standard}', 'The plans:\n  economy - {economy}\n  standard - {standard}'],
  'setup.q.plan': ['الخطة', 'Plan'],
  'setup.badPlan': ['اكتب economy أو standard.', 'Type economy or standard.'],
  'setup.q.programming': ['هل تريد قسم البرمجة (متابعة مشاريعك على GitHub)؟', 'Do you want the programming department (following your projects on GitHub)?'],
  'setup.noProgramming': ['بدون قسم البرمجة: يمكنك إضافته لاحقاً بـ office add programming.', 'No programming department: you can add it later with office add programming.'],
  'setup.nameHint': ['(اضغط Enter لإبقاء الاسم المقترح، أو اكتب أي اسم.)', '(Press Enter to keep the suggested Arabic name; the page shows names in Arabic. You can type any name.)'],
  'setup.err.noProgramming': ['المكتب بلا قسم برمجة: شغّل office add programming أولاً.', 'This office has no programming department: run office add programming first.'],
  'setup.err.noProgrammingHere': ['لا قسم برمجة في المكتب ليُزال', 'The office has no programming department to remove'],
  'setup.err.programmingExists': ['قسم البرمجة موجود في المكتب', 'The office already has the programming department'],
  'setup.q.ghUser': ['اسم مستخدمك على GitHub', 'Your GitHub user name'],
  'setup.q.ghOrgs': ['منظمات GitHub التي تتابعها (افصل بفاصلة، أو اتركها فارغة)', 'GitHub organizations you follow (separated by commas, or leave empty)'],
  'setup.q.manager': ['اسم المدير العام', 'Name of the general manager'],
  'setup.q.ghFollower': ['اسم متابع GitHub', 'Name of the GitHub follower'],
  'setup.q.keepProject': ['إبقاء المشروع «{name}» ({id})؟', 'Keep the project "{name}" ({id})?'],
  'setup.q.addProject': ['إضافة مشروع؟', 'Add a project?'],
  'setup.q.moreProject': ['مشروع آخر؟', 'Another project?'],
  'setup.noProject': ['بدون مشروع الآن: يمكنك إضافته لاحقاً بـ office add project.', 'No project for now: you can add one later with office add project.'],
  'setup.q.team': ['هل تريد قسم تسويق وتصميم؟', 'Do you want a marketing and design team?'],
  'setup.q.keepBrand': ['إبقاء البراند «{name}» ({id})؟', 'Keep the brand "{name}" ({id})?'],
  'setup.q.addBrand': ['إضافة براند؟', 'Add a brand?'],
  'setup.q.moreBrand': ['براند آخر؟', 'Another brand?'],
  'setup.noBrand': ['القسم يحتاج براند واحداً على الأقل: لم يُضف القسم، وتضيفه لاحقاً بـ office add team.', 'The team needs at least one brand: the team was not added; add it later with office add team.'],
  'setup.written': ['\nانكتب الإعداد: {file} ({n} موظفين).', '\nConfiguration written: {file} ({n} agents).'],
  'setup.kept': ['تعليمات {list} موجودة فبقيت كما هي (لتجديدها: office setup --refresh-instructions).', 'The instructions of {list} already exist and were kept (to renew them: office setup --refresh-instructions).'],
  'setup.q.changePw': ['تغيير كلمة سر الصفحة؟', 'Change the page password?'],
  'setup.q.pw': ['كلمة سر الصفحة (12 حرفاً أو أكثر، أو اتركها فارغة لتوليد واحدة)', 'Page password (12 characters or more, or leave empty to generate one)'],
  'setup.pw.short': ['قصيرة: 12 حرفاً على الأقل.', 'Too short: 12 characters at least.'],
  'setup.pw.again': ['أعد كتابتها', 'Type it again'],
  'setup.pw.mismatch': ['غير متطابقتين.', 'They do not match.'],
  'setup.err.pwShort': ['كلمة السر أقصر من 12 حرفاً', 'The password is shorter than 12 characters'],
  'setup.pw.box': ['\n┌─ كلمة سر الصفحة: انسخها الآن، فهي لا تُحفظ في أي ملف ولن تظهر مرة ثانية ─┐\n   {password}\n└─ (نسيتها؟ الأمر office password يضع كلمة جديدة) ─┘', '\n+- Page password: copy it now, it is not saved in any file and will not be shown again -+\n   {password}\n+- (forgot it? the command office password sets a new one) -+'],
  'setup.pw.saved': ['انحفظت كلمة السر.', 'The password is saved.'],
  'setup.gitLinked': ['تم ربط git بتسجيل دخول gh (لقراءة المستودعات الخاصة).', 'git is now linked to the gh sign-in (to read private repositories).'],
  'setup.err.noConfigSetup': ['لا يوجد إعداد: شغّل office setup أولاً', 'There is no configuration: run office setup first'],
  'setup.err.noConfig': ['لا يوجد إعداد', 'There is no configuration'],
  'setup.err.maxAgents': ['وصل المكتب للحد الأقصى من الموظفين (20)', 'The office reached the maximum number of agents (20)'],
  'setup.err.noProjectName': ['بدون اسم لا يمكن إضافة مشروع', 'A project cannot be added without a name'],
  'setup.err.teamExists': ['قسم التسويق والتصميم موجود', 'The marketing and design team already exists'],
  'setup.err.maxAgentsTeam': ['الموظفون سيتجاوزون الحد الأقصى (20)', 'The agents would exceed the maximum (20)'],
  'setup.err.noTeamName': ['بدون اسم لا يمكن إضافة القسم', 'The team cannot be added without a name'],
  'setup.err.needBrand2': ['القسم يحتاج براند: حقل brand (name وid وabout وplatforms)', 'The team needs a brand: the field brand (name, id, about and platforms)'],
  'setup.err.noTeam': ['لا يوجد قسم تسويق وتصميم في هذا المكتب', 'This office has no marketing and design team'],
  'setup.err.noTeamYet': ['لا يوجد قسم تسويق: أضفه أولاً بـ office add team', 'There is no marketing team: add it first with office add team'],
  'setup.err.noBrandName': ['بدون اسم لا يمكن إضافة براند', 'A brand cannot be added without a name'],
  'setup.err.noProjectId': ['لا يوجد مشروع بهذا المعرّف: {id}', 'There is no project with this id: {id}'],
  'setup.err.plan': ['الخطة economy أو standard', 'The plan is economy or standard'],

  // ---- bin/set-password.js, bin/assets.js, bin/scheduler.js ----
  'pw.written': ['Password written to {file}. Read it, then delete the file.', 'Password written to {file}. Read it, then delete the file.'],
  'pw.ask': ['New password (12 characters or more): ', 'New password (12 characters or more): '],
  'pw.short': ['Too short: nothing changed.', 'Too short: nothing changed.'],
  'pw.saved': ['Password saved.', 'Password saved.'],
  'assets.http': ['تعذّر تنزيل مجسّم الشخصيات (HTTP {status})', 'Could not download the character model (HTTP {status})'],
  'assets.fail': ['تعذّر تنزيل مجسّم الشخصيات ({err})', 'Could not download the character model ({err})'],
  'assets.hash': ['ملف مجسّم الشخصيات الذي نزل لا يطابق المتوقع، فلم يُحفظ', 'The downloaded character model file does not match what is expected, so it was not saved'],
  'sched.noStart': ['المجدول لم يبدأ: {err}', 'The scheduler did not start: {err}'],
};

const out = {};
for (const [key, [ar, en]] of Object.entries(rows)) out[key] = { ar, en };
module.exports = out;
