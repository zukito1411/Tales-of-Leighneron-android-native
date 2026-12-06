from pathlib import Path
import sys
p=Path(sys.argv[1]);s=p.read_text()
def swap(a,b):
 global s
 assert s.count(a)==1,(a,s.count(a))
 s=s.replace(a,b)
swap('androidRoot.addChild(gameRoot);', '''androidRoot.addChild(gameRoot);
globalThis.__qaDump=()=>{
 const visit=(v,d)=>{if(d>6)return;console.log('[qa-view]',d,v.localName,v.className,String(v.style?.backgroundColor),v.visibility,v.getActualSize?.(),v.nativeView?.getVisibility?.(),v.nativeView?.getAlpha?.());v.eachChild?.(c=>{visit(c,d+1);return true})};
 visit(androidRoot,0);
 const game=window.__qaGame;const world=game?.scene?.getScene('world');console.log('[qa-state]',JSON.stringify({ready:game?.registry.get('worldReady'),cinematic:world?.cinematicDirector?.active,player:world?.player&&{x:world.player.x,y:world.player.y},npcs:world?.npcs?.length}));
};''')
swap('game = createdGame;', 'game = createdGame;window.__qaGame=game;')
swap("console.info('[android] World ready');", "console.info('[android] World ready');for(const n of [4,35,65])setTimeout(()=>{try{globalThis.__qaDump()}catch(e){console.log('[qa-dump-error]',e.stack)}},n*1000);")
swap('function renderStoryPanel(node) {', "function renderStoryPanel(node) {console.log('[qa-story] render',node.localName,node.svgChildren.map(c=>c.localName));")
swap("node.panelKey = key;", "node.panelKey = key;console.log('[qa-story] decoded',path,viewport,node.imageSource.width,node.imageSource.height);")


swap("alpha: false, antialias: false, powerPreference: 'high-performance', threaded: false,", "alpha: false, antialias: false, powerPreference: 'high-performance', threaded: true,")
swap("const node = createNode(storyPanel ? 'story-panel-image' : type, props);", "const node = createNode(type, props);")
helper="""
function qaInline(node,path){
 if(node.__path===path)return node.__data;
 const file=new java.io.RandomAccessFile(path,'r');
 try{const bytes=Array.create('byte',file.length());file.readFully(bytes);node.__data='data:image/'+(path.endsWith('.webp')?'webp':'png')+';base64,'+android.util.Base64.encodeToString(bytes,2);node.__path=path;return node.__data;}finally{file.close()}
}
"""
swap('function markup(node, color) {',helper+'function markup(node, color) {')
swap('? (0,_local_fetch__WEBPACK_IMPORTED_MODULE_1__.packagedAssetPath)(value) : value;', '? qaInline(node,(0,_local_fetch__WEBPACK_IMPORTED_MODULE_1__.packagedAssetPath)(value)) : value;')
s=s.replace('v.nativeView?.getVisibility?.(),v.nativeView?.getAlpha?.()', 'v.nativeView?.getVisibility?.(),v.nativeView?.getAlpha?.(),v.nativeView?.getWidth?.(),v.nativeView?.getHeight?.()')

p.write_text(s)
