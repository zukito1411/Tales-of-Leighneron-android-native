import re
import sys
from pathlib import Path

path = Path(sys.argv[1])
source = path.read_text()
core = re.search(r'(_nativescript_core__WEBPACK_IMPORTED_MODULE_\d+__)/\* \.Screen', source)[1]
match = re.search(r"registerView\('canvas', (.*?), false\);", source)
canvas = match[1]
replacement = f"""
const qaWidth = Object.values({core}).find(value => value?.name === 'width' && value.setNative);
const qaHeight = Object.values({core}).find(value => value?.name === 'height' && value.setNative);
const qaPercent = Object.values(__webpack_require__('./node_modules/@nativescript/canvas/Canvas/utils.js')).find(value => typeof value === 'function' && value.name === 'setParentPercentSize');
class QADisplayCanvas extends {canvas} {{
  [qaWidth.setNative](value) {{this.__setLayoutLength(qaWidth.setNative, value);qaPercent(this, true, value);}}
  [qaHeight.setNative](value) {{this.__setLayoutLength(qaHeight.setNative, value);qaPercent(this, false, value);}}
}}
registerView('canvas', QADisplayCanvas, false);
"""
source = source[:match.start()] + replacement + source[match.end():]
marker = "const node = installNodeAccessors(createVisualElement(qualityLayout ? 'div' : tag));"
assert source.count(marker) == 1
source = source.replace(marker, marker + "\n  if(tag === 'svg'){node.gpu=false;node.threaded=false;node.sync=true;}")
marker = '  installNodeAccessors(gameRoot);'
assert source.count(marker) == 1
source = source.replace(marker, marker + f"""
  const qaApp = Object.values({core}).find(value => value && typeof value === 'object' && value.android && typeof value.run === 'function');
  const Receiver = android.content.BroadcastReceiver.extend({{
    onReceive(context, intent) {{
      try {{
        const command = intent.getStringExtra('command');
        if(command === 'click') {{
          const label = intent.getStringExtra('label');
          const node = gameRoot.querySelectorAll('button').find(node => node.accessibilityLabel === label || node.textContent?.trim() === label);
          if(!node) {{console.info('[qa-ui] missing', label);return;}}
          node.notify({{eventName:'tap',object:node}});
          console.info('[qa-ui] clicked', label);
        }}
        if(command === 'state') {{
          const game = window.__mernondnaGame;
          const world = game?.scene.getScene('world');
          const terrain = game?.registry.get('presentationStreamPerf');
          console.info('[qa-state]', JSON.stringify({{
            ready:game?.registry.get('worldReady'),cinematic:world?.cinematicDirector?.active,
            npcs:world?.npcs?.length,terrain,work:game?.registry.get('presentationPerf')?.backgroundWork,
            player:world?.player ? {{x:world.player.x,y:world.player.y,visible:world.player.visible}} : null,
          }}));
          if(game?.registry.get('worldReady') && !world?.cinematicDirector?.active && world?.npcs?.length > 0 && terrain?.active > 0) console.info('[qa-state] playable');
          const profile=game?.registry.get('presentationPerf');
          if(profile) console.info('[qa-perf]',JSON.stringify({{fps:profile.pacing?.fps,cpu:profile.cpuAvgMs,simulation:profile.simulationCpuMs,render:profile.renderAvgMs,draws:profile.drawCalls,stream:profile.stream}}));
        }}
      }}catch(error){{console.error('[qa-ui] failed',error.stack??error);}}
    }}
  }});
  globalThis.__qaReceiver=new Receiver();
  qaApp.android.context.registerReceiver(globalThis.__qaReceiver,new android.content.IntentFilter('com.mernondna.rpg25d.QA'),android.content.Context.RECEIVER_EXPORTED);
  console.info('[qa-ui] ready');
""")
path.write_text(source)
