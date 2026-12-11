'use strict';
// Isolated visual preview. No network requests, application state, financial logic, or backend changes.
// Photograph: Imam Reza shrine.jpg — Mohammad Hosein Tabatabaeian (Mohebin14), CC BY-SA 3.0.
// Adaptation: resized to 320x196 and re-encoded to WebP, no crop; photo adaptation remains CC BY-SA 3.0.
// Source: https://commons.wikimedia.org/wiki/File:Imam_Reza_shrine.jpg
// License: https://creativecommons.org/licenses/by-sa/3.0/
// SHA-256 of embedded photo bytes: bc25d38543fc50c4f63a76c69e9da77e462945f23433d8a2086ec8f01adb4f9c
(function mountVisualPreview(doc,win,photo,now=()=>new Date()){
  const view=doc.getElementById("view");
  if(!view||doc.getElementById("miri-visual-preview"))return;
  const make=(tag,text,cls)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;};
  const panel=make("section",undefined,"wrap");panel.id="miri-visual-preview";panel.hidden=true;
  const css=make("style");css.textContent=`
#miri-visual-preview[hidden]{display:none!important}
#miri-visual-preview{margin-block:18px 0;box-sizing:border-box}
#miri-visual-preview *{box-sizing:border-box}
#miri-visual-preview .mv-card{display:grid;grid-template-columns:minmax(0,1fr) minmax(210px,320px);gap:24px;align-items:center;padding:clamp(18px,3vw,32px);border-radius:24px;background:linear-gradient(120deg,#081a31,#13395b);color:#fff;border:1px solid #42617c;box-shadow:0 10px 28px #071b3326}
#miri-visual-preview h2{margin:0 0 8px;color:#f8d385;font-size:clamp(22px,3vw,34px);line-height:1.3}
#miri-visual-preview p{margin:0 0 18px;color:#e1e9f3;font-size:15px;line-height:1.6}
#miri-visual-preview .mv-clocks{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#miri-visual-preview .mv-clock{min-width:0;padding:12px;border:1px solid #7891ab;border-radius:14px;background:#ffffff12}
#miri-visual-preview .mv-city{display:block;font-size:14px;color:#f6dfa6}
#miri-visual-preview time{display:block;direction:ltr;text-align:start;font:600 clamp(20px,3vw,30px)/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums;color:#fff;white-space:nowrap}
#miri-visual-preview figure{margin:0;min-width:0}
#miri-visual-preview img{display:block;width:100%;height:auto;border-radius:14px}
#miri-visual-preview figcaption{font-size:11px;line-height:1.5;margin-block-start:8px;color:#e1e9f3;overflow-wrap:anywhere}
#miri-visual-preview a{color:#f8d385;text-decoration:underline}
@media(max-width:650px){#miri-visual-preview .mv-card{grid-template-columns:1fr;gap:18px}#miri-visual-preview figure{max-width:320px;width:100%;margin-inline:auto}#miri-visual-preview .mv-clock{padding:10px}}
@media(max-width:350px){#miri-visual-preview .mv-clocks{grid-template-columns:1fr}}
`;
  const card=make("div",undefined,"mv-card"), info=make("div"),title=make("h2"),desc=make("p"),clocks=make("div",undefined,"mv-clocks");
  const names=[],times=[];
  for(let i=0;i<2;i++){const cell=make("div",undefined,"mv-clock"),name=make("span",undefined,"mv-city"),time=make("time");time.dir="ltr";names.push(name);times.push(time);cell.append(name,time);clocks.append(cell);}
  info.append(title,desc,clocks);
  const figure=make("figure"),img=make("img");img.width=320;img.height=196;img.src="data:image/webp;base64,"+photo;img.decoding="async";img.addEventListener("error",()=>{figure.hidden=true;card.style.gridTemplateColumns="minmax(0,1fr)";});
  const credit=make("figcaption"),source=make("a","Imam Reza shrine.jpg");source.href="https://commons.wikimedia.org/wiki/File:Imam_Reza_shrine.jpg";source.target="_blank";source.rel="noopener noreferrer";
  const author=make("span"," — Mohammad Hosein Tabatabaeian. "),lic=make("a","CC BY-SA 3.0");lic.href="https://creativecommons.org/licenses/by-sa/3.0/";lic.target="_blank";lic.rel="noopener noreferrer";
  const changes=make("span"," — resized and compressed (WebP); not cropped.");credit.append(source,author,lic,changes);figure.append(img,credit);card.append(info,figure);panel.append(css,card);
  const labels={ar:["مرحباً بكم في Miri Iran","توقيت بغداد وطهران الآن","🇮🇶 بغداد · العراق","🇮🇷 طهران · إيران","حرم الإمام الرضا في مشهد"," — تم تصغير الصورة وضغطها دون قص."],fa:["به Miri Iran خوش آمدید","ساعت محلی بغداد و تهران","🇮🇶 بغداد · عراق","🇮🇷 تهران · ایران","حرم امام رضا در مشهد"," — تغییر اندازه و فشرده‌سازی، بدون برش."],en:["Welcome to Miri Iran","Local time in Baghdad and Tehran","🇮🇶 Baghdad · Iraq","🇮🇷 Tehran · Iran","Imam Reza Shrine in Mashhad"," — resized and compressed (WebP); not cropped."]};
  const zones=["Asia/Baghdad","Asia/Tehran"];
  const fmts=zones.map(timeZone=>new Intl.DateTimeFormat("en-GB",{timeZone,hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",numberingSystem:"latn"}));
  let prev="";
  const refresh=()=>{
    const route=win.location.hash.replace(/^#\/?/,"");
    panel.hidden=route!==""&&route!=="home";
    if(panel.hidden)return;
    const lang=String(doc.documentElement.lang||"ar").split("-")[0],l=labels[lang]||labels.ar;
    if(lang!==prev){title.textContent=l[0];desc.textContent=l[1];names[0].textContent=l[2];names[1].textContent=l[3];img.alt=l[4];changes.textContent=l[5];panel.setAttribute("aria-label",l[1]);prev=lang;}
    const date=now();times.forEach((el,i)=>{el.textContent=fmts[i].format(date);el.dateTime=date.toISOString();});
  };
  refresh();
  view.before(panel);
  win.addEventListener("hashchange",refresh);
  win.setInterval(refresh,1000);
})(document,window,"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");
