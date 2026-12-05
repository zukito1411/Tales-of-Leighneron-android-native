from pathlib import Path
import json
import sys

d=Path(sys.argv[1])
def substitute(file,old,new):
    p=d/file
    s=p.read_text()
    assert s.count(old)==1,(file,old[:80],s.count(old))
    p.write_text(s.replace(old,new))
bundle='bundle.mjs'
substitute(bundle,"props.className === 'graphics-quality-copy'", "['graphics-quality-copy','game-loading-fill'].includes(props.className)")
p=d/bundle
lines=p.read_text().splitlines(keepends=True)
for i,line in enumerate(lines):
    if line.startswith('module.exports = ".game-shell {'):
        lines[i]='module.exports = '+json.dumps(Path(__file__).with_name('candidate-layout.css').read_text())+';\n'
        break
else:
    raise ValueError('Android override stylesheet missing')
p.write_text(''.join(lines))
substitute(bundle,'androidRoot.addChild(gameRoot);',"""androidRoot.addChild(gameRoot);
globalThis.__qaViews=()=>{
 const visit=(view,depth)=>{
 if(depth>4)return;
 const v=view.nativeView;
 console.log('[surface]',depth,view.className,view.cssType,view.visibility,v?.getVisibility?.(),String(v?.getWidth?.())+'x'+String(v?.getHeight?.()),v?.isShown?.(),String(view.style?.backgroundColor));
 view.eachChild?.(child=>{visit(child,depth+1);return true});
 };
 visit(androidRoot,0);
 const decor=androidRoot.nativeView.getRootView();
 const children=(v,d)=>{if(d>8)return;console.log('[decor]', d,String(v.getClass().getSimpleName()),v.getWidth(),v.getHeight(),v.getVisibility(),v.getAlpha());for(let i=0;i<(v.getChildCount?.()??0);i++)children(v.getChildAt(i),d+1)};
 children(decor,0);
};
globalThis.__qaExposeWorld=()=>{gameRoot.opacity=0;setTimeout(()=>gameRoot.opacity=1,20000);};
""")
substitute('src_App_tsx.mjs',"console.info('[android] World ready');","""{console.info('[android] World ready');
setTimeout(()=>{try{globalThis.__qaViews()}catch(e){console.log('[surface] inspect failed',String(e))}},2500);
setTimeout(()=>{globalThis.__qaExposeWorld();console.log('[qa] world isolated')},65000);
}""")
substitute('src_game_MernondnaGame_ts.mjs','this.presentedScene = scene;',"""this.presentedScene = scene;
if(!this.__qaSample && this.game.registry.get('worldReady')===true) {
 this.__qaSample=true;
 try{
 const gl=this.renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;let samples=[];
 for(const x of [.25,.5,.75])for(const y of [.25,.5,.75]){
 const rgba=new Uint8Array(4);
 gl.readPixels(Math.floor(w*x),Math.floor(h*y),1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
 samples.push(Array.from(rgba).join(','));
 }
 console.log('[surface] GL frame',w,h,this.renderer.info.render.calls,samples.join(' '),gl.getError());
 }catch(e){console.log('[surface] GL sample failed',String(e))}
}""")
