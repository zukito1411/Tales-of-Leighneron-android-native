from pathlib import Path
import json,re,sys
p=Path(sys.argv[1]);s=p.read_text()
def swap(a,b):
 global s
 assert s.count(a)==1,(a,s.count(a))
 s=s.replace(a,b)
swap('const { default: Game } = await Promise.resolve(/* import() */).then(() => (__webpack_require__("../src/App.tsx")));',"const Game = Object.values(__webpack_require__('./app/render-check.js')).find(value => value?.name === 'RenderCheck');")
names=list(json.loads(Path(sys.argv[2]).read_text())['files'])
swap('      void checkGameFiles();\n    } catch (error)', "      Object.values(__webpack_require__('./app/local-fetch.js')).find(value => value?.name === 'registerDownloadedAssets')('/data/user/0/com.mernondna.rpg25d/files/qa-assets',"+json.dumps(names)+");\n      void openGame();\n    } catch (error)")
old="  const node = installNodeAccessors(createVisualElement(qualityLayout || cinematicTitle ? 'div' : tag));"
new="""  const stackedCopy = tag === 'span' && !props.className && Array.isArray(props.children)
    && props.children.some(child => child?.type === 'strong')
    && props.children.some(child => child?.type === 'small');
  const node = installNodeAccessors(createVisualElement(qualityLayout || cinematicTitle || stackedCopy ? 'div' : tag));"""
swap(old,new)
swap("  if (cinematicTitle) node.className = 'native-cinematic-title';", "  if (cinematicTitle) node.setAttribute('class','native-cinematic-title');\n  if (stackedCopy) node.setAttribute('class','native-stacked-copy');")
lines=s.splitlines(keepends=True)
for i,line in enumerate(lines):
 if line.startswith('module.exports = ".game-shell {'):
  lines[i]='module.exports = '+json.dumps(Path(__file__).with_name('map-candidate.css').read_text())+';\n'
  break
else:raise RuntimeError('Native override stylesheet missing')
p.write_text(''.join(lines))
