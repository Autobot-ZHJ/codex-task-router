"""Build both language variants from the single canonical source tree."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from xml.sax.saxutils import escape
import hashlib,json,re

ROOT=Path(__file__).resolve().parent.parent
FILES=('package.json','src/extension.js','src/router.py','src/core.js','src/platform.js','src/quota.js','src/chats.js','src/analytics.js','src/markdown.js','src/context.js','src/token-saver.js','src/context-mode-bridge.js','assets/icon.svg','README.md')
PAT=re.compile(r'[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+(?:[ A-Za-z0-9/·–-]+[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+)*')
TYPES='<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="js" ContentType="application/javascript"/><Default Extension="py" ContentType="text/plain"/><Default Extension="md" ContentType="text/markdown"/><Default Extension="svg" ContentType="image/svg+xml"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>'

def localized_content(name,lang,maps):
    if name=='README.md':
        return (ROOT/('README.zh-CN.md' if lang=='zh-CN' else 'README.md')).read_text(encoding='utf-8-sig')
    text=(ROOT/name).read_text(encoding='utf-8-sig')
    name=Path(name).name
    if lang=='en-US' and name in maps:
        mapping=maps[name]
        def translate(match):
            original=match.group(0)
            if original not in mapping:
                raise ValueError(f'Missing English translation in {name}: {original}')
            return mapping[original]
        text='\n'.join(line if name=='router.py' and 're.compile' in line else PAT.sub(translate,line) for line in text.splitlines())+'\n'
        if name=='extension.js':
            text=text.replace('zh-CN','en-US')
    return text
def add(z,name,data):
    info=ZipInfo(name,date_time=(2020,1,1,0,0,0))
    info.compress_type=ZIP_DEFLATED
    z.writestr(info,data.encode('utf-8') if isinstance(data,str) else data)
def build():
    p=json.loads((ROOT/'package.json').read_text(encoding='utf-8-sig'))
    version=p['version']
    if not re.fullmatch(r'\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?',version):raise ValueError('Invalid extension version')
    maps=json.loads((ROOT/'localization/en-US.json').read_text(encoding='utf-8'))
    out=ROOT/'dist';out.mkdir(exist_ok=True)
    hashes=[]
    for lang in ('zh-CN','en-US'):
        manifest=f'''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
 <Metadata><Identity Language="{lang}" Id="{escape(p['name'])}" Version="{escape(version)}" Publisher="{escape(p['publisher'])}"/><DisplayName>Codex Task Router</DisplayName><Description xml:space="preserve">Local difficulty routing for OpenAI Codex</Description><Categories>Other</Categories><Tags>codex,model-router</Tags></Metadata>
 <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/>
 <Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/><Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/></Assets>
</PackageManifest>'''
        dest=out/f'codex-task-router-{version}-{lang}.vsix'
        with ZipFile(dest,'w',ZIP_DEFLATED) as z:
            add(z,'[Content_Types].xml',TYPES)
            add(z,'extension.vsixmanifest',manifest)
            for f in FILES:add(z,'extension/'+f,localized_content(f,lang,maps))
        with ZipFile(dest) as z:
            assert z.testzip() is None
            assert set(z.namelist())=={'[Content_Types].xml','extension.vsixmanifest',*('extension/'+f for f in FILES)}
            assert json.loads(z.read('extension/package.json'))['version']==version
        hashes.append(hashlib.sha256(dest.read_bytes()).hexdigest()+'  '+dest.name)
        print(dest)
    (out/'SHA256SUMS.txt').write_text('\n'.join(hashes)+'\n',encoding='utf-8')
if __name__=='__main__':build()
