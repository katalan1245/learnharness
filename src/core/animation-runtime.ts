/**
 * TEACHER ANIMATIONS (docs/animations-plan.md): the player runtime that runs
 * inside the sandboxed frame, and the document builder shared by the lesson
 * card and the animation maker's frame check.
 *
 * A scene is a classic script that calls
 *
 *   LH.animation({
 *     mode: "2d" | "3d",            // 2d: an SVG stage; 3d: a three.js scene
 *     width: 800, height: 450,       // stage aspect (2d: the SVG viewBox)
 *     steps: [{ caption: "…", duration: 2.5 }, …],
 *     setup(ctx) { … },              // build objects once
 *     frame(ctx, f) { … },           // set everything for time f.t — PURE in time
 *   });
 *
 * Because frame() depends only on time, the player can scrub, step, change
 * speed and replay, and the maker can render any moment exactly. The player
 * (play/pause, scrubber, step back/forward, speed, captions, replay) is the
 * runtime's, never the scene's. 3D scenes get drag-to-rotate and
 * pinch/scroll zoom on top of whatever camera frame() sets.
 *
 * Parent ↔ frame messages: the card sends {type:"lh-anim", scheme:"dark"|"light"}
 * and {type:"lh-anim", visible:boolean}; the frame reports size and errors
 * through the demo bridge (components/artifacts/demo-card.tsx).
 */

export type AnimationMode = "2d" | "3d";

export interface AnimationStep {
	caption: string;
	duration: number;
}

export interface AnimationDocumentOptions {
	scene: string;
	mode: AnimationMode;
	scheme?: "dark" | "light";
	/** The bundled three.js IIFE (defines window.THREE). Required for 3d. */
	threeSource?: string;
	/** Start playing without waiting for the parent's visibility message. */
	autoplay?: boolean;
}

/** A script body is embedded inside <script>…</script>: neutralize any
 *  closing tag or comment opener without changing what the JS means. */
export function scriptSafe(source: string): string {
	return source.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}

const STYLE = `
:root{color-scheme:light;--lh-bg:#ffffff;--lh-fg:#1b1d21;--lh-muted:#6b7280;--lh-faint:#e5e7eb;--lh-panel:#f4f5f7;
--lh-blue:#2563eb;--lh-orange:#ea580c;--lh-green:#16a34a;--lh-red:#dc2626;--lh-purple:#7c3aed;--lh-teal:#0d9488;--lh-yellow:#ca8a04}
:root[data-scheme=dark]{color-scheme:dark;--lh-bg:#17181b;--lh-fg:#e8e9ec;--lh-muted:#9ca3af;--lh-faint:#33363d;--lh-panel:#202227;
--lh-blue:#60a5fa;--lh-orange:#fb923c;--lh-green:#4ade80;--lh-red:#f87171;--lh-purple:#a78bfa;--lh-teal:#2dd4bf;--lh-yellow:#facc15}
*{box-sizing:border-box}
html,body{margin:0;background:var(--lh-bg);color:var(--lh-fg);font:14px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
#lh-frame{position:relative;width:100%;background:var(--lh-bg)}
#lh-stage{position:relative;width:100%;overflow:hidden;touch-action:none}
#lh-stage>svg,#lh-stage>canvas{display:block;width:100%;height:100%}
#lh-stage svg text{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;fill:var(--lh-fg)}
#lh-caption{min-height:2.9em;padding:8px 12px 6px;display:flex;gap:10px;align-items:baseline}
#lh-step{flex:none;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--lh-muted);font-variant-numeric:tabular-nums}
#lh-text{flex:1;font-size:14px}
#lh-controls{display:flex;align-items:center;gap:4px;padding:4px 8px 8px}
#lh-controls button{appearance:none;border:0;background:transparent;color:var(--lh-fg);height:32px;min-width:32px;padding:0 6px;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font:inherit;font-size:12px;font-variant-numeric:tabular-nums}
#lh-controls button:hover{background:var(--lh-panel)}
#lh-controls button:focus-visible{outline:2px solid var(--lh-blue);outline-offset:1px}
#lh-controls svg{width:16px;height:16px;fill:currentColor}
#lh-track{position:relative;flex:1;height:32px;cursor:pointer;touch-action:none;margin:0 6px}
#lh-rail{position:absolute;left:0;right:0;top:14px;height:4px;border-radius:2px;background:var(--lh-faint)}
#lh-fill{position:absolute;left:0;top:14px;height:4px;border-radius:2px;background:var(--lh-fg)}
#lh-knob{position:absolute;top:9px;width:14px;height:14px;margin-left:-7px;border-radius:50%;background:var(--lh-fg)}
.lh-tick{position:absolute;top:11px;width:2px;height:10px;margin-left:-1px;background:var(--lh-bg)}
#lh-time{color:var(--lh-muted);font-size:11px;min-width:64px;text-align:right;font-variant-numeric:tabular-nums}
#lh-hint{position:absolute;right:8px;bottom:6px;font-size:11px;color:var(--lh-muted);pointer-events:none;opacity:.8}
#lh-error{display:none;padding:12px;color:var(--lh-red);font-size:13px}
@media (max-width:420px){#lh-time{display:none}}
`;

const ICONS = {
	play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
	pause: '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
	replay: '<svg viewBox="0 0 24 24"><path d="M12 5V1L7 6l5 5V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z"/></svg>',
	prev: '<svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zM9.5 12 18 18V6z"/></svg>',
	next: '<svg viewBox="0 0 24 24"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/></svg>',
};

/** The runtime (plain ES2020, runs in the sandboxed frame). */
export const ANIMATION_RUNTIME = String.raw`(function(){
"use strict";
var ICONS=${JSON.stringify(ICONS)};
var SVGNS="http://www.w3.org/2000/svg";
var root=document.documentElement;
var state={spec:null,ctx:null,total:0,starts:[],t:0,playing:false,speed:1,visible:false,wanted:false,last:0,raf:0,ready:false,error:null,orbit:{theta:0,phi:0,zoom:1}};
var readyResolve;var ready=new Promise(function(r){readyResolve=r});
function clamp(x,a,b){return Math.min(b,Math.max(a,x))}
function lerp(a,b,p){return a+(b-a)*p}
function ease(p){p=clamp(p,0,1);return p<.5?4*p*p*p:1-Math.pow(-2*p+2,3)/2}
function seg(p,a,b){return ease(b<=a?(p>=b?1:0):(p-a)/(b-a))}
function css(name){return getComputedStyle(root).getPropertyValue("--lh-"+name).trim()}
var COLOR_NAMES=["bg","fg","muted","faint","panel","blue","orange","green","red","purple","teal","yellow"];
function cssColors(){var o={};COLOR_NAMES.forEach(function(n){o[n]="var(--lh-"+n+")"});return o}
function valueColors(){var o={};COLOR_NAMES.forEach(function(n){o[n]=css(n)});return o}
function el(tag,attrs,parent){var e=document.createElementNS(SVGNS,tag);if(attrs)for(var k in attrs){if(k==="text")e.textContent=attrs[k];else e.setAttribute(k,attrs[k])}(parent||state.ctx.svg).appendChild(e);return e}
function fail(message){state.error=message;var box=document.getElementById("lh-error");if(box){box.style.display="block";box.textContent="This animation could not run: "+message}setTimeout(function(){throw new Error(message)});readyResolve(false)}
function fmt(s){s=Math.max(0,s);var m=Math.floor(s/60),r=Math.floor(s%60);return m+":"+(r<10?"0":"")+r}
function stepAt(t){var i=0;for(var k=0;k<state.starts.length;k++){if(t>=state.starts[k]-1e-9)i=k}return i}
function info(t){var spec=state.spec,i=stepAt(t),st=state.starts[i],d=spec.steps[i].duration;var stepT=clamp(t-st,0,d);return{t:t,total:state.total,step:i,stepT:stepT,p:d>0?stepT/d:1,steps:spec.steps.length}}
function draw(){
 var spec=state.spec,ctx=state.ctx;if(!spec||!ctx)return;
 var f=info(state.t);
 try{spec.frame(ctx,f)}catch(e){fail("frame() threw: "+(e&&e.message||e));return}
 if(spec.mode==="3d"){applyOrbit();ctx.renderer.render(ctx.scene,ctx.camera)}
 ui(f);
}
function applyOrbit(){
 var ctx=state.ctx,o=state.orbit,c=ctx.camera,tg=ctx.target;
 if(!o.theta&&!o.phi&&o.zoom===1)return;
 var v=c.position.clone().sub(tg);var s=new THREE.Spherical().setFromVector3(v);
 s.theta+=o.theta;s.phi=clamp(s.phi+o.phi,0.05,Math.PI-0.05);s.radius*=o.zoom;
 c.position.copy(new THREE.Vector3().setFromSpherical(s).add(tg));c.lookAt(tg);
}
var $={};
function ui(f){
 if(!$.text)return;
 var spec=state.spec;
 $.step.textContent="Step "+(f.step+1)+"/"+spec.steps.length;
 $.text.textContent=spec.steps[f.step].caption||"";
 var pct=state.total>0?state.t/state.total*100:0;
 $.fill.style.width=pct+"%";$.knob.style.left=pct+"%";
 $.time.textContent=fmt(state.t)+" / "+fmt(state.total);
 var atEnd=state.t>=state.total-1e-6;
 $.play.innerHTML=state.playing?ICONS.pause:(atEnd?ICONS.replay:ICONS.play);
 $.play.setAttribute("aria-label",state.playing?"Pause":(atEnd?"Replay":"Play"));
 $.speed.textContent=(state.speed===0.5?"0.5":String(state.speed))+"\u00d7";
}
function tick(now){
 state.raf=0;
 if(!state.playing)return;
 var dt=state.last?Math.min(0.1,(now-state.last)/1000):0;state.last=now;
 state.t=Math.min(state.total,state.t+dt*state.speed);
 if(state.t>=state.total){state.playing=false}
 draw();
 if(state.playing)state.raf=requestAnimationFrame(tick);
}
function setPlaying(on){
 if(on&&state.t>=state.total-1e-6)state.t=0;
 state.playing=on&&state.ready&&!state.error;state.last=0;
 if(state.playing&&!state.raf)state.raf=requestAnimationFrame(tick);
 draw();
}
function seek(t){state.t=clamp(t,0,state.total);draw()}
function jumpStep(dir){
 var i=stepAt(state.t),st=state.starts[i];
 if(dir<0){seek(state.t-st>0.6||i===0?st:state.starts[i-1])}
 else{seek(i+1<state.starts.length?state.starts[i+1]:state.total)}
}
function buildPlayer(){
 var frame=document.createElement("div");frame.id="lh-frame";
 frame.innerHTML='<div id="lh-stage"></div><div id="lh-caption"><span id="lh-step"></span><span id="lh-text" aria-live="polite"></span></div>'+
 '<div id="lh-controls"><button id="lh-play" type="button"></button><button id="lh-prev" type="button" aria-label="Previous step">'+ICONS.prev+'</button>'+
 '<button id="lh-next" type="button" aria-label="Next step">'+ICONS.next+'</button><div id="lh-track" role="slider" tabindex="0" aria-label="Timeline"><div id="lh-rail"></div><div id="lh-fill"></div><div id="lh-knob"></div></div>'+
 '<span id="lh-time"></span><button id="lh-speed" type="button" aria-label="Speed"></button></div><div id="lh-error"></div>';
 document.body.appendChild(frame);
 ["stage","step","text","play","prev","next","track","fill","knob","time","speed"].forEach(function(k){$[k]=document.getElementById("lh-"+k)});
 $.play.onclick=function(){setPlaying(!state.playing)};
 $.prev.onclick=function(){jumpStep(-1)};
 $.next.onclick=function(){jumpStep(1)};
 $.speed.onclick=function(){state.speed=state.speed===1?2:state.speed===2?0.5:1;draw()};
 var dragging=false;
 function scrubTo(x){var r=$.track.getBoundingClientRect();seek(clamp((x-r.left)/r.width,0,1)*state.total)}
 $.track.addEventListener("pointerdown",function(e){dragging=true;state.wasPlaying=state.playing;state.playing=false;$.track.setPointerCapture(e.pointerId);scrubTo(e.clientX)});
 $.track.addEventListener("pointermove",function(e){if(dragging)scrubTo(e.clientX)});
 $.track.addEventListener("pointerup",function(){dragging=false;if(state.wasPlaying)setPlaying(true)});
 $.track.addEventListener("keydown",function(e){if(e.key==="ArrowLeft"){seek(state.t-1);e.preventDefault()}if(e.key==="ArrowRight"){seek(state.t+1);e.preventDefault()}});
 document.addEventListener("keydown",function(e){if(e.target===$.track)return;if(e.key===" "||e.key==="k"){setPlaying(!state.playing);e.preventDefault()}else if(e.key==="ArrowLeft"){jumpStep(-1)}else if(e.key==="ArrowRight"){jumpStep(1)}});
}
function ticks(){
 if(!$.track)return;
 state.starts.forEach(function(st,i){if(i===0)return;var d=document.createElement("div");d.className="lh-tick";d.style.left=(st/state.total*100)+"%";$.track.insertBefore(d,$.fill)});
}
function stageSize(){var spec=state.spec;var w=$.stage.clientWidth||spec.width;return{w:w,h:Math.round(w*spec.height/spec.width)}}
function setup2d(){
 var spec=state.spec;var s=stageSize();$.stage.style.height=s.h+"px";
 var svg=document.createElementNS(SVGNS,"svg");svg.setAttribute("viewBox","0 0 "+spec.width+" "+spec.height);svg.setAttribute("preserveAspectRatio","xMidYMid meet");
 $.stage.appendChild(svg);
 state.ctx={svg:svg,width:spec.width,height:spec.height,colors:cssColors(),el:el};
 window.addEventListener("resize",function(){$.stage.style.height=stageSize().h+"px"});
}
function setup3d(){
 if(typeof THREE==="undefined")throw new Error("three.js is not available");
 var spec=state.spec;var s=stageSize();$.stage.style.height=s.h+"px";
 var renderer;
 try{renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})}catch(e){throw new Error("3D is not supported here (WebGL unavailable)")}
 renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1));renderer.setSize(s.w,s.h,false);
 $.stage.appendChild(renderer.domElement);
 var scene=new THREE.Scene();var colors=valueColors();scene.background=new THREE.Color(colors.bg);
 var camera=new THREE.PerspectiveCamera(45,spec.width/spec.height,0.1,1000);camera.position.set(4,3,6);camera.lookAt(0,0,0);
 state.ctx={THREE:THREE,scene:scene,camera:camera,renderer:renderer,target:new THREE.Vector3(0,0,0),width:spec.width,height:spec.height,colors:colors};
 window.addEventListener("resize",function(){var z=stageSize();$.stage.style.height=z.h+"px";renderer.setSize(z.w,z.h,false);draw()});
 var hint=document.createElement("div");hint.id="lh-hint";hint.textContent="Drag to rotate \u00b7 scroll to zoom \u00b7 double-click resets";$.stage.appendChild(hint);
 var pts={},startDist=0,startZoom=1;
 $.stage.addEventListener("pointerdown",function(e){$.stage.setPointerCapture(e.pointerId);pts[e.pointerId]={x:e.clientX,y:e.clientY};var ids=Object.keys(pts);if(ids.length===2){var a=pts[ids[0]],b=pts[ids[1]];startDist=Math.hypot(a.x-b.x,a.y-b.y);startZoom=state.orbit.zoom}});
 $.stage.addEventListener("pointermove",function(e){var p=pts[e.pointerId];if(!p)return;var ids=Object.keys(pts);
  if(ids.length===1){state.orbit.theta-=(e.clientX-p.x)*0.01;state.orbit.phi-=(e.clientY-p.y)*0.01}
  p.x=e.clientX;p.y=e.clientY;
  if(ids.length===2&&startDist>0){var a=pts[ids[0]],b=pts[ids[1]];state.orbit.zoom=clamp(startZoom*startDist/Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),0.3,3)}
  if(!state.playing)draw()});
 function up(e){delete pts[e.pointerId]}
 $.stage.addEventListener("pointerup",up);$.stage.addEventListener("pointercancel",up);
 $.stage.addEventListener("wheel",function(e){e.preventDefault();state.orbit.zoom=clamp(state.orbit.zoom*Math.exp(e.deltaY*0.001),0.3,3);if(!state.playing)draw()},{passive:false});
 $.stage.addEventListener("dblclick",function(){state.orbit={theta:0,phi:0,zoom:1};draw()});
}
function applyScheme(scheme){
 root.setAttribute("data-scheme",scheme==="dark"?"dark":"light");
 if(state.ctx&&state.spec&&state.spec.mode==="3d"){var c=valueColors();state.ctx.colors=c;state.ctx.scene.background=new THREE.Color(c.bg)}
 draw();
}
function validate(spec){
 if(!spec||typeof spec!=="object")return"LH.animation needs a spec object";
 if(spec.mode!=="2d"&&spec.mode!=="3d")return'mode must be "2d" or "3d"';
 if(!Array.isArray(spec.steps)||spec.steps.length===0)return"steps must be a non-empty array";
 for(var i=0;i<spec.steps.length;i++){var s=spec.steps[i];if(!s||typeof s.caption!=="string"||!(s.duration>0))return"step "+(i+1)+" needs a caption and a positive duration"}
 if(typeof spec.frame!=="function")return"frame(ctx, f) is required";
 return null;
}
window.LH={
 animation:function(spec){
  if(state.spec){fail("LH.animation was called twice");return}
  var problem=validate(spec);if(problem){fail(problem);return}
  spec.width=spec.width>0?spec.width:800;spec.height=spec.height>0?spec.height:450;
  state.spec=spec;var acc=0;state.starts=spec.steps.map(function(s){var st=acc;acc+=s.duration;return st});state.total=acc;
  try{
   if(spec.mode==="3d")setup3d();else setup2d();
   if(typeof spec.setup==="function")spec.setup(state.ctx);
  }catch(e){fail((e&&e.message)||String(e));return}
  ticks();state.ready=true;draw();readyResolve(true);
  if(state.wanted&&state.visible)setPlaying(true);
 },
 clamp:clamp,lerp:lerp,ease:ease,seg:seg,
};
window.__lhAnim={
 ready:ready,
 get total(){return state.total},
 get steps(){return state.spec?state.spec.steps.slice():[]},
 get starts(){return state.starts.slice()},
 get error(){return state.error},
 get size(){return state.spec?{width:state.spec.width,height:state.spec.height}:null},
 seek:function(t){state.playing=false;seek(t)},
 play:function(){setPlaying(true)},
};
window.addEventListener("message",function(e){
 var d=e.data;if(!d||d.type!=="lh-anim")return;
 if(d.scheme)applyScheme(d.scheme);
 if(typeof d.visible==="boolean"){
  state.visible=d.visible;
  if(!d.visible){if(state.playing){state.wanted=true;setPlaying(false)}}
  else if(state.wanted){state.wanted=false;setPlaying(true)}
 }
});
document.addEventListener("visibilitychange",function(){if(document.hidden&&state.playing){state.wanted=true;setPlaying(false)}});
window.addEventListener("error",function(e){if(!state.ready&&!state.error)fail(e.message||"script error")});
document.addEventListener("DOMContentLoaded",function(){
 if(!state.spec&&!state.error)fail("the scene never called LH.animation");
});
buildPlayer();
var reduce=window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;
state.wanted=!reduce&&root.getAttribute("data-autoplay")!=="off";
state.visible=root.getAttribute("data-autoplay")==="on";
})();`;

/** The complete document for one animation. */
export function buildAnimationDocument(options: AnimationDocumentOptions): string {
	const scheme = options.scheme === "dark" ? "dark" : "light";
	const autoplay = options.autoplay === undefined ? "" : ` data-autoplay="${options.autoplay ? "on" : "off"}"`;
	const three = options.mode === "3d" && options.threeSource ? `<script>${scriptSafe(options.threeSource)}</script>` : "";
	return `<!doctype html><html data-scheme="${scheme}"${autoplay}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${STYLE}</style></head><body>${three}<script>${scriptSafe(ANIMATION_RUNTIME)}</script><script>${scriptSafe(options.scene)}</script></body></html>`;
}
