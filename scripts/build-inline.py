"""Create an in-chat version from the same TS code, using the pinned Rapier CDN."""
from pathlib import Path
import re,sys
s=Path('dist-inline/index.html').read_text()
js=re.search(r'<script[^>]*>(.*?)</script>',s,re.S).group(1)
m=re.match(r'import\*as (\w+) from"([^"]+)";',js)
assert m
identifier,url=m.groups()
js=js[m.end():]
css=re.search(r'<style[^>]*>(.*?)</style>',s,re.S).group(1)
css+="""
#cr-inline-root-011{position:relative;min-width:0;color:#ecede4;background:#151d20;border-radius:12px;overflow:hidden;font:14px system-ui,-apple-system,sans-serif}
#cr-inline-root-011 .shell{min-height:0;padding:0}
#cr-inline-root-011 .viewer{height:320px}
#cr-inline-root-011 .arena .viewer{height:350px}
#cr-inline-root-011 .modal-bg{position:absolute;inset:0;align-items:start;padding-top:60px}
#cr-inline-root-011 .modal{max-height:none}
#cr-inline-root-011 .topnav{flex-wrap:wrap;overflow:visible}
#cr-inline-root-011 .partstrip{max-width:100%}
#cr-inline-root-011 .content{padding:10px}
#cr-inline-root-011 .garage{grid-template-columns:1fr}
#cr-inline-root-011 .controls button{min-width:48px;min-height:45px}
#cr-inline-root-011 .arena .controlbar{flex-wrap:wrap}
@media(min-width:850px){#cr-inline-root-011 .garage{grid-template-columns:minmax(0,1fr) minmax(315px,370px)}}
@media(max-width:420px){#cr-inline-root-011 .viewer{height:270px}#cr-inline-root-011 .arena .viewer{height:300px}#cr-inline-root-011 .controls{gap:4px}#cr-inline-root-011 .controls button{padding:6px;min-width:42px;font-size:11px}}
"""
root='<div id="cr-inline-root-011" aria-label="Crafty Rumble 3D playable preview"><div style="padding:24px;color:#eee;background:#222b2d">Loading Crafty Rumble 3D…</div></div>'
error='document.getElementById("cr-inline-root-011").textContent="The 3D physics engine could not load in this preview. Please open the standalone playtest in a browser.";'
fragment=root+'\n<style>'+css+'</style>\n<script>\n(async()=>{try{const '+identifier+'=await import('+repr(url)+');\n'+js+'\n}catch(err){console.error(err);'+error+'}})();\n</script>\n'
out=Path(sys.argv[1]);out.write_text(fragment);assert out.stat().st_size<1024*1024
print('Inline preview:',out,out.stat().st_size,'bytes')
