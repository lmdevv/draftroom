/** Pages of our own that show what ordinary sites do. */
const page = (title: string, css: string, body: string, root = "") => `<!doctype html>
<html lang="en" ${root}>
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; background: #ffffff; color: #1e293b; font: 16px/1.5 sans-serif; }
#root { width: 860px; padding: 28px; background: #ffffff; }
${css}
</style>
</head>
<body>${body}</body>
</html>`;

const longText =
  "The ferry leaves the old harbor at seven and follows the coast for most of the morning. " +
  "Bring a warm coat, because the wind on the upper deck stays cold until noon.";

const article = page(
  "Harbor walk",
  `h1 { font: 700 38px/1.15 serif; margin: 0 0 8px; }
h2 { font-size: 22px; margin: 24px 0 8px; }
.meta { color: #64748b; font-size: 14px; margin-bottom: 18px; }
p { margin: 0 0 14px; }
a { color: #1d4ed8; }
code { background: #e2e8f0; padding: 2px 5px; border-radius: 4px; font: 14px monospace; }
mark { background: #fde68a; }
.lead::first-letter { float: left; font: 700 52px/0.9 serif; padding-right: 8px; color: #b91c1c; }
.note { background: #ecfdf5; border-left: 4px solid #059669; border-radius: 6px; padding: 14px 18px; margin: 0 0 16px; }
blockquote { margin: 0 0 16px; padding-left: 16px; border-left: 3px solid #cbd5e1; font-style: italic; }
ul, ol { margin: 0 0 14px; padding-left: 28px; }
pre { margin: 0 0 14px; padding: 14px; border-radius: 8px; background: #0f172a; color: #e2e8f0; font: 13px/1.6 monospace; }`,
  `<article id="root">
<h1>A morning walk along the harbor</h1>
<div class="meta">Written by Mara · 6 min read</div>
<p class="lead">${longText} ${longText}</p>
<p>Check the <code>timetable.txt</code> file first, then read the <a href="/route?token=abc123secret">route notes</a>,
which <strong>always</strong> list <em>late changes</em> and one <mark>marked warning</mark> per day. ${longText}</p>
<div class="note">${longText} Tickets are sold on board.</div>
<h2>What to bring</h2>
<ul><li>Water and bread</li><li>A map with <b>bold</b> labels<ul><li>One spare battery</li></ul></li><li>Good shoes</li></ul>
<ol start="3"><li>Find the pier</li><li>Wait for the bell</li></ol>
<blockquote>${longText}</blockquote>
<pre><code style="background:none;padding:0">function depart(hour) {
  return hour >= 7;
}</code></pre>
<p style="font-variant:small-caps">Small Capitals at the End</p>
<p>First line of the address,<br>second line after a break.</p>
<div>Loose text before a block<div>a block of its own</div>and loose text after it</div>
</article>`,
);

const dashboard = page(
  "Orchard numbers",
  `#root { display: grid; grid-template-columns: 180px 1fr; gap: 20px; background: #f1f5f9; padding: 20px; }
nav { display: flex; flex-direction: column; gap: 6px; background: #0f172a; color: #cbd5e1; border-radius: 12px; padding: 14px; }
nav a { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 8px; font-size: 14px; }
nav a.on { background: #334155; color: #ffffff; }
.icon { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
.cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 14px; }
.card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08); }
.card b { display: block; font-size: 26px; margin-top: 4px; }
.card small { color: #15803d; }
.pill { display: inline-block; background: #dcfce7; color: #166534; border-radius: 99px; padding: 2px 10px; font-size: 12px; margin-left: 8px; }
.row { display: flex; justify-content: space-around; background: #ffffff; border-radius: 12px; padding: 12px; margin-bottom: 14px; }
.row.reversed { flex-direction: row-reverse; justify-content: flex-start; gap: 24px; }
.chart { display: flex; align-items: flex-end; gap: 8px; height: 130px; background: #ffffff; border-radius: 12px; padding: 12px; margin-bottom: 14px; }
.chart i { flex: 1; background: linear-gradient(#818cf8, #4338ca); border-radius: 4px 4px 0 0; }
.bar { height: 8px; background: #e2e8f0; border-radius: 99px; overflow: hidden; margin-top: 10px; }
.bar i { display: block; width: 62%; height: 100%; background: #4338ca; }
.tall { height: 84px; background: #fef3c7; font-size: 15px; }`,
  `<div id="root">
<nav><a class="on"><svg class="icon" viewBox="0 0 24 24"><path d="M3 12l9-9 9 9M5 10v10h14V10"/></svg>Trees</a>
<a><svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>Seasons</a>
<a><svg class="icon"><use href="#leaf"/></svg>Harvest</a></nav>
<main>
<div class="cards"><div class="card">Apples<b>42,190</b><small>+12 %</small></div>
<div class="card">Pears<span class="pill">Live</span><b>1,204</b><small>+3 %</small></div>
<div class="card">Plums<b>9,310</b><div class="bar"><i></i></div></div></div>
<div class="row"><span>North</span><span>East</span><span>South</span></div>
<div class="row reversed"><span>First</span><span>Second</span><span>Third</span></div>
<div class="chart">${[40, 65, 30, 80, 95, 55, 70].map((height) => `<i style="height:${String(height)}%"></i>`).join("")}</div>
<div class="tall">Text at the top of a taller box</div>
</main></div>
<svg width="0" height="0" style="position:absolute"><symbol id="leaf" viewBox="0 0 24 24"><path d="M4 20C4 9 11 4 20 4c0 9-5 16-16 16zM4 20l9-9"/></symbol></svg>`,
);

const form = page(
  "Garden club",
  `form { display: grid; gap: 14px; width: 460px; }
label { display: grid; gap: 4px; font-size: 14px; }
input, select, textarea { font: 15px sans-serif; }
.field { border: 1px solid #94a3b8; border-radius: 8px; padding: 8px 10px; background: #f8fafc; width: 100%; }
.field::placeholder { color: #9ca3af; }
.inline { display: flex; align-items: center; gap: 8px; }
button { justify-self: start; border: 0; border-radius: 8px; background: #166534; color: #ffffff; padding: 10px 18px; font: 600 15px sans-serif; }
progress, meter, input[type="range"] { width: 100%; }`,
  `<div id="root"><form>
<label>Your name<input class="field" name="person" placeholder="Name on the list"></label>
<label>Plot<select class="field"><option>North bed</option><option>South bed</option></select></label>
<label>Wishes<textarea class="field" rows="3" placeholder="What would you like to grow?"></textarea></label>
<label class="inline"><input type="checkbox" checked> Send me the seed list</label>
<label class="inline"><input type="radio" name="time"> Mornings</label>
<label>Water<input type="range" value="70"></label>
<label>Season<progress value="0.4"></progress></label>
<label>Marker<input type="color" value="#e11d48"></label>
<button type="button">Join the club</button>
</form></div>`,
);

const table = page(
  "Tide table",
  `table { border-collapse: collapse; width: 100%; font-size: 15px; }
caption { text-align: left; font-weight: 700; padding-bottom: 8px; }
th, td { border: 1px solid #cbd5e1; padding: 10px 12px; text-align: left; }
th { background: #1e3a8a; color: #ffffff; }
.number { text-align: right; }
tr.even td { background: #eff6ff; }
td.span { background: #fef3c7; vertical-align: middle; }`,
  `<div id="root"><table><caption>Tides this week</caption>
<thead><tr><th>Port</th><th>Day</th><th class="number">High</th><th class="number">Low</th></tr></thead>
<tbody><tr><td class="span" rowspan="2">Westpier</td><td>Monday</td><td class="number">4.2 m</td><td class="number">0.9 m</td></tr>
<tr class="even"><td>Tuesday</td><td class="number">4.4 m</td><td class="number">0.7 m</td></tr>
<tr><td>Eastpier</td><td>Monday</td><td class="number">3.8 m</td><td class="number">1.1 m</td></tr></tbody></table></div>`,
);

const rightToLeft = page(
  "ספריית הנמל",
  `h1 { font-size: 30px; margin: 0 0 10px; }
.row { display: flex; gap: 14px; align-items: center; background: #f1f5f9; border-radius: 10px; padding: 12px; margin-bottom: 14px; }
.tag { background: #7c3aed; color: #ffffff; border-radius: 6px; padding: 4px 12px; }
.grid { display: grid; grid-template-columns: 2fr 1fr; gap: 12px; }
.grid div { background: #fee2e2; padding: 12px; }`,
  `<div id="root"><h1>הספרייה ליד הנמל</h1>
<p>הספרייה פתוחה בכל יום משעה תשע בבוקר. אפשר לשאול ספרים, לשבת ליד החלון ולקרוא בשקט עד הערב, ובקיץ יש גם שולחנות בחצר.</p>
<div class="row"><span class="tag">חדש</span><span>ספרי ים</span><span>מפות</span></div>
<div class="grid"><div>עמודה רחבה</div><div>עמודה צרה</div></div>
<ul><li>פריט ראשון</li><li>פריט שני</li></ul></div>`,
  'dir="rtl"',
);

const dark = page(
  "Night sky",
  `html { background: #0b1120; color-scheme: dark; } body { background: none; color: #e2e8f0; }
#root { background: none; }
h1 { font-size: 30px; margin: 0 0 8px; }
.panel { border: 1px solid #334155; border-radius: 12px; padding: 18px; margin-top: 16px; }
.shine { font-size: 34px; font-weight: 700; background: linear-gradient(90deg, #f472b6, #60a5fa); -webkit-background-clip: text; background-clip: text; color: transparent; }`,
  `<div id="root"><h1>What to see tonight</h1><p>${longText}</p>
<div class="panel">Three planets stand low in the west after sunset.</div><p class="shine">Clear until midnight</p></div>`,
);

const icons = page(
  "Icon shelf",
  `#root { display: flex; flex-wrap: wrap; gap: 18px; }
.box { width: 84px; height: 84px; display: grid; place-items: center; border-radius: 14px; background: #eef2ff; color: #4338ca; }
.line { width: 40px; height: 40px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linejoin: round; }
.solid { width: 40px; height: 40px; } .solid .a { fill: #f97316; } .solid .b { fill: #0ea5e9; opacity: 0.6; }
.soft { width: 40px; height: 40px; fill: url(#shade); }`,
  `<div id="root">
<div class="box"><svg class="line" viewBox="0 0 24 24"><path d="M4 7h16v13H4zM8 7V4h8v3"/></svg></div>
<div class="box"><svg class="line"><use href="#bell"/></svg></div>
<div class="box"><svg class="solid" viewBox="0 0 24 24"><circle class="a" cx="9" cy="12" r="7"/><rect class="b" x="10" y="6" width="12" height="12" rx="3"/></svg></div>
<div class="box"><svg class="soft" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg></div>
<div class="box"><svg class="line" viewBox="0 0 24 24"><g transform="rotate(45 12 12)"><path d="M12 3v18M3 12h18"/></g></svg></div></div>
<svg width="0" height="0" style="position:absolute"><defs><linearGradient id="shade" x2="0" y2="1"><stop offset="0" stop-color="#22c55e"/><stop offset="1" stop-color="#14532d"/></linearGradient></defs>
<symbol id="bell" viewBox="0 0 24 24"><path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 22h4"/></symbol></svg>`,
);

const transforms = page(
  "Turned cards",
  `#root { position: relative; height: 470px; }
.card { position: absolute; width: 120px; height: 80px; display: grid; place-items: center; border-radius: 10px; background: #4338ca; color: #ffffff; }
.group { position: absolute; }`,
  `<div id="root">
<div class="card" style="left:30px;top:40px;transform:rotate(20deg)">turned</div>
<div class="card" style="left:220px;top:40px;transform:scale(1.4)">larger</div>
<div class="card" style="left:440px;top:40px;rotate:-30deg">rotate</div>
<div class="card" style="left:640px;top:40px;scale:0.7">smaller</div>
<div class="group" style="left:50px;top:200px;width:260px;height:180px;background:#fde68a;transform:rotate(15deg)"><div class="card" style="left:20px;top:20px">inside</div><p style="position:absolute;left:20px;top:110px;margin:0">text in a turned box</p></div>
<div class="group" style="left:420px;top:220px;width:300px;height:200px;background:#bbf7d0;transform:scale(0.6);transform-origin:0 0"><div class="card" style="left:20px;top:20px">in small</div><p style="position:absolute;left:20px;top:110px;margin:0;font-size:24px">scaled text</p></div>
</div>`,
);

const pictures = page(
  "Paint shelf",
  `#root { display: grid; grid-template-columns: repeat(4, 180px); gap: 16px; }
.c { height: 110px; border-radius: 12px; padding: 8px; font-size: 13px; color: #ffffff; }`,
  `<div id="root">
<div class="c" style="background:url(/photo.png) center/cover">cover</div>
<div class="c" style="background:url(/photo.png) 0 0/45px 45px repeat">tiles</div>
<div class="c" style="background:url(/photo.png) center/60px 60px no-repeat #fecaca;color:#000">one</div>
<div class="c" style="background:linear-gradient(135deg,#f97316,#be185d)">linear</div>
<div class="c" style="background:radial-gradient(circle at 30% 30%,#fde047,#6d28d9)">radial</div>
<img class="c" src="/photo.png" alt="Soft colors" style="object-fit:contain;background:#e2e8f0;width:180px">
<div class="c" style="background:linear-gradient(#0008,#0008),url(/photo.png) center/cover">shade</div>
<div class="c" style="color:#000;border:3px dashed #be123c">dashed</div></div>`,
);

const special = page(
  "Odd shapes",
  `.columns { columns: 3; column-gap: 24px; font-size: 14px; margin-bottom: 18px; }
.flex { display: flex; gap: 18px; }
.c { width: 150px; height: 110px; background: #0f766e; color: #ffffff; padding: 8px; font-size: 14px; }`,
  `<div id="root"><div class="columns">${longText} ${longText} ${longText}</div><div class="flex">
<div class="c" style="mask-image:linear-gradient(#000,transparent)">mask</div>
<div class="c" style="clip-path:polygon(50% 0,100% 100%,0 100%)">clip</div>
<div class="c" style="writing-mode:vertical-rl">vertical text</div>
<div class="c" style="transform:skewX(15deg)">skewed</div>
<div class="c" style="background:repeating-linear-gradient(45deg,#0369a1 0 10px,#075985 10px 20px)">stripes</div></div></div>`,
);

const oneLine = page(
  "Narrow labels",
  `#root { font-family: "Liberation Sans Narrow", "Made Up Sans", Arial, sans-serif; }
.tab { display: inline-block; padding: 8px 14px; border-radius: 8px; background: #e0e7ff; }
.cell { width: 146px; background: #fee2e2; }`,
  `<div id="root"><span class="tab">Same-origin frame</span><div class="cell">Same-origin frame</div>
<ul><li>One item of a list<ul><li>One item inside</li></ul></li></ul>
<p style="font-family:'Helvetica Neue',Georgia,serif">A serif at the end of the list</p>
<p style="font-family:'Made Up Mono',ui-monospace,Menlo,monospace">A monospace at the end</p></div>`,
);

const zoomed = page(
  "Larger print",
  `body { zoom: 1.25; }
#root { width: 640px; }
.pair { display: flex; gap: 12px; } .pair div { border: 2px solid #6366f1; padding: 12px; font-size: 18px; }
iframe { border: 2px solid #334155; margin-top: 14px; }`,
  `<div id="root"><h2>A page in larger print</h2><div class="pair"><div>One</div><div>Two</div></div><p>${longText}</p>
<iframe width="400" height="130" srcdoc="<body style='margin:10px;font:16px sans-serif;background:#ecfeff'><b>Text in a frame</b><img src='/photo.png' width='120' height='60' style='display:block;margin-top:8px' alt=''></body>"></iframe></div>`,
);

const sticky = page(
  "Long reading",
  `header { position: sticky; top: 0; background: #1e3a8a; color: #ffffff; padding: 14px 28px; }
section { height: 420px; padding: 28px; } section:nth-of-type(even) { background: #f1f5f9; }`,
  `<header>Reading room</header>${[1, 2, 3, 4].map((part) => `<section>Part ${String(part)}. ${longText}</section>`).join("")}`,
);

/** Every secret has the word SECRET in it, so a test can look for the word. */
const secrets = page(
  "Inbox",
  ".cut { overflow: hidden; height: 20px; }",
  `<div id="root" data-token="SECRET-data" title="SECRET-title">
<div id="editable" contenteditable>x</div>
<p style="visibility:hidden">SECRET-invisible</p><p style="opacity:0">SECRET-clear</p>
<p style="position:absolute;left:-9999px">SECRET-aside</p><p style="display:none">SECRET-none</p>
<p style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">SECRET-reader</p>
<a href="/reset?token=SECRET-token&page=2">reset</a><a href="https://ann:SECRET-pass@example.test/">open</a>
<a href="https://example.test/#access_token=SECRET-fragment">jump</a>
<input type="hidden" value="SECRET-hidden"><input value="SECRET-filled"><input autocomplete="cc-number" value="SECRET-card">
<input type="email" value="SECRET-mail"><input type="password" value="SECRET-password" placeholder="Password">
<input name="otp" inputmode="numeric" value="SECRET-code"><textarea>SECRET-area</textarea>
<select><option>Pick one</option><option selected>SECRET-choice</option></select>
<div class="cut"><p>visible</p><p>SECRET-below</p></div><!-- SECRET-comment -->
<svg width="20" height="20" data-user="SECRET-svg"><title>SECRET-label</title><!-- SECRET-note --><circle r="5" cx="9" cy="9" data-id="SECRET-circle"/></svg>
<img src="/photo.png?sig=SECRET-picture" width="40" alt="Colors"><img src="/missing.png?sig=SECRET-missing" width="40" height="20" alt="">
<p>Text that anyone can see</p></div>`,
);

const picking = page(
  "Picking",
  ".part { width: 220px; height: 70px; margin-bottom: 10px; }",
  `<div id="root"><button id="off" class="part" disabled>Sold out</button>
<iframe id="frame" class="part" srcdoc="<body style='margin:0'><button id='inner' style='width:200px;height:60px' onclick='parent.frameClicks=1'>Inside a frame</button>"></iframe>
<form id="named" class="part"><select name="style"><option>Classic</option></select><input name="tagName" placeholder="Label"><input name="childNodes" hidden></form>
<div id="real" class="part" style="background:#fca5a5">Real part</div><div id="decoy" class="part" style="background:#93c5fd">Decoy part</div>
<dialog id="dialog"><div id="modal" class="part" style="background:#bbf7d0">Part of a dialog</div></dialog></div>`,
);

export const snapshotPages = {
  secrets,
  picking,
  article,
  dashboard,
  form,
  table,
  "right-to-left": rightToLeft,
  dark,
  icons,
  transforms,
  pictures,
  special,
  "one-line": oneLine,
  zoomed,
  sticky,
} as const;

/** A page with the given number of elements, and more CSS rules than elements where asked. */
export function largePage(elements: number, rules = 0): string {
  const cards = Math.round(elements / 5);

  const css = Array.from(
    { length: rules },
    (_, index) =>
      `.r${String(index)} .part:not(.x${String(index)}) { color: #${String(index % 900).padStart(3, "0")}; }`,
  ).join("\n");

  return page(
    "Stock list",
    `#root { display: flex; flex-wrap: wrap; gap: 8px; width: 1400px; }
.item { width: 190px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; }
.item h3 { margin: 0; font-size: 15px; } .item p { margin: 4px 0; font-size: 13px; color: #475569; }
${css}`,
    `<div id="root">${Array.from(
      { length: cards },
      (_, index) =>
        `<div class="item part"><h3>Crate ${String(index)}</h3><p>Shelf <b>${String(index % 40)}</b></p><span class="part">${String(index * 3)} pieces</span></div>`,
    ).join("")}</div>`,
  );
}
