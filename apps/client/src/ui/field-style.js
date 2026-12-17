export function installFieldStyle() {
  if (document.getElementById('uo-field-style')) return;
  const style = document.createElement('style');
  style.id = 'uo-field-style';
  style.textContent = `
.uo-field,.uo-field-pick,.uo-field-strip,.uo-field-photo nav{
 --gold:#f3d392;--edge:#706246;--sea:#83e5c4;--dim:#b3c6c6;
 color:#f6efd9;font:14px/1.45 "Segoe UI",sans-serif;position:fixed;z-index:1110;
 background:linear-gradient(125deg,#14272a,#0c161b 65%);border:1px solid var(--edge);
 box-shadow:0 12px 40px #000b,inset 0 0 0 3px #0e1719,inset 0 0 0 4px #786744;
 border-radius:9px;box-sizing:border-box;font-variant-numeric:tabular-nums;pointer-events:auto;
}
.uo-field *,.uo-field-strip *{box-sizing:border-box}
.uo-field{top:clamp(6px,9vh,84px);right:clamp(6px,4vw,85px);width:min(496px,100vw - 12px);max-height:86vh;
 display:flex;flex-direction:column;padding:7px;isolation:isolate;}
.uo-field :where(header,nav,.field-line),.uo-field-strip,.uo-field-photo nav{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.uo-field header{padding:13px 15px;justify-content:space-between;border-bottom:1px solid #dcb967;
 background:linear-gradient(90deg,#051216 4%,#061620b8 38%,#07151618),url('/custom/ui/valley-at-dawn.webp') center 53%/cover}
.uo-field header strong{font:600 26px/1.1 Georgia,serif;text-shadow:0 2px 6px black}
.uo-field small{font-size:12px;color:var(--dim);display:block}
.uo-field header small{font:bold 10px/1.6 "Segoe UI",sans-serif;text-transform:uppercase;letter-spacing:2px;color:var(--gold)}
.uo-field nav{padding:8px 8px 0}
.uo-field nav button{flex:1}
.uo-field-pick{pointer-events:none;max-width:215px;overflow-wrap:anywhere;padding:10px 13px;color:var(--gold);z-index:1210}
:is(.uo-field,.uo-field-photo,.uo-field-strip) button,.uo-field input,.uo-field select{
 color:var(--gold);background:#142227;border:1px solid #63563e;font:600 13px/1.2 "Segoe UI",sans-serif;
 border-radius:4px;padding:8px 10px;cursor:pointer;min-height:32px;outline-offset:2px}
.uo-field input{color:white;background:#081317;width:100%;font-weight:400;cursor:text;flex:1;min-width:110px}
.uo-field input::placeholder{color:#9ba9ac}
.uo-field select{flex:1;min-width:132px;color:#eddfbc}
.uo-field .field-item[data-outfit]{border-left:3px solid #6cc9af}
.uo-field .field-item strong small{font-weight:400;font-size:11px}
.uo-field .field-detail button{padding:7px 8px}
.uo-field .field-filters button{padding:7px;flex:auto}
:is(.uo-field,.uo-field-photo,.uo-field-strip) button:is(:hover,[aria-pressed=true]){background:linear-gradient(120deg,#245148,#163632);border-color:#67bdab;color:#b1fee1}
.uo-field button:disabled{opacity:.52;cursor:default}
.uo-field section{min-height:0;overflow:auto;scrollbar-color:#948261 #0b1519;padding:5px 12px 10px;overscroll-behavior:contain}
.uo-field h3{margin:12px 0 6px;font:600 17px Georgia,serif;color:var(--gold)}
.uo-field p{margin:6px 0 12px;color:var(--dim);font-size:13px;overflow-wrap:anywhere}
.uo-field .field-line{margin:7px 0}
.uo-field .field-line>*{min-width:0;overflow-wrap:anywhere}
.uo-field .field-line>strong,.uo-field .field-line>div{flex:1}
.uo-field .field-table{max-height:23vh;overflow:auto;scrollbar-color:#948261 #0b1519}
.uo-field .field-item{display:flex;align-items:center;text-align:left;width:100%;padding:5px 8px;gap:9px;margin:2px 0;color:#faefd8}
.uo-field .field-item>strong{flex:1;overflow-wrap:anywhere}
.uo-field .field-icon{display:inline-grid;place-items:center;flex:none;width:24px;height:24px;background:#081113;border:1px solid #554b32;border-radius:4px;color:#dfc487}
.uo-field .field-icon canvas{position:static!important;width:21px!important;height:21px!important;display:block;pointer-events:none}
.uo-field .field-item>small{font-weight:400}
.uo-field :is(.field-detail,article){padding:6px 11px;background:#08151ac7;border:1px solid #314446;border-radius:4px;margin:10px 0}
.uo-field article .field-line{margin:4px 0}
.uo-field .field-detail{padding:7px 10px}
.uo-field .field-detail>div+div{border-top:1px solid #273536;padding-top:5px}
.uo-field .field-detail small{min-width:60px;text-align:right}
.uo-field output{margin:0 10px 5px;color:var(--sea);font-size:13px}
.uo-field .warn,.uo-field-strip .warn{color:#ffb1a3}
.uo-field .good,.uo-field-strip .good{color:var(--sea)}
.uo-field progress{width:100%;height:7px;accent-color:var(--sea);display:block}
.uo-field progress.warn{accent-color:#ea8971}
.uo-field-strip{left:50%;transform:translateX(-50%);padding:6px 11px;gap:12px;max-width:calc(100vw - 8px);
 width:max-content;font-weight:bold;font-size:13px;z-index:710;justify-content:center}
.uo-field-strip button{padding:4px 9px;min-height:27px}
.uo-field-strip[hidden]{display:none}
.uo-field-strip span{max-width:150px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.uo-field-photo{position:fixed;inset:0;z-index:1300;pointer-events:auto}
.uo-field-photo nav{bottom:12px;left:50%;transform:translateX(-50%);width:max-content;max-width:98vw;padding:9px 14px}
body.uo-field-quiet :is(.uo-journal-panel,.uo-hud-panel),body.uo-field-shooting :is(.uo-game-panel,.uo-chatbar,.uo-journal-panel,.uo-hud-panel,.uo-field-strip,.uo-field-pick){visibility:hidden!important}
@media (max-width:620px),(max-height:550px){
 .uo-field{max-height:calc(100vh - 12px);top:6px;right:6px}
 .uo-field header{padding:8px}
 .uo-field button{font-size:12px;padding:7px}
 .uo-field-strip{gap:6px}
 .uo-field-strip span:nth-of-type(n+4){display:none}
}
`;
  document.head.append(style);
}
