"""Chromium UI regression for the v1.6 compact inline counts."""
import asyncio
from pathlib import Path
from playwright.async_api import async_playwright

BASE = Path(__file__).resolve().parents[1]
ID = '1234567890123456789'
OTHER = '1234567890123456788'

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, executable_path='/usr/bin/chromium', args=['--no-sandbox','--disable-dev-shm-usage'])
        page = await browser.new_page(viewport={'width':740,'height':820})
        await page.set_content((BASE/'panel.html').read_text('utf-8'))
        await page.evaluate('''() => {
            window.__saved = {}; window.__requests=[]; window.__mode='success';
            window.__currentId='1234567890123456789';
            window.__media=[{url:'https://pbs.twimg.com/media/HDcFkm3aMAMJVLD?format=jpg&name=large'}];
            window.__storage={};
            if(!window.crypto.subtle)Object.defineProperty(window.crypto,'subtle',{value:{digest:async()=>new Uint8Array(32).buffer}});
            window.chrome={
              storage:{local:{get:async defaults=>({...defaults,...window.__storage}),set:async values=>Object.assign(window.__storage,values)}},
              windows:{getLastFocused:async ()=>({tabs:[{id:88,active:true,url:'https://x.com/test/status/'+window.__currentId}]})},
              scripting:{executeScript:async()=>[{result:{tweetId:window.__currentId,media:window.__media}}]}
            };
            window.fetch=async url=>{
              window.__requests.push(url);
              if (window.__mode==='fail' || (window.__mode==='partial' && url.includes('G4Mp'))) return new Response('',{status:503});
              if (url.endsWith('name=orig'))return new Response('',{status:404});
              const bytes=new Uint8Array(600);bytes.set([0xff,0xd8,0xff,0xe0]);
              return new Response(bytes,{status:200,headers:{'content-type':'image/jpeg'}});
            };
        }''')
        await page.add_script_tag(path=str(BASE/'media_utils.js'))
        await page.add_script_tag(path=str(BASE/'panel.js'))
        await page.wait_for_function("document.querySelector('#tweetInfo').textContent.includes('活动')")
        await page.evaluate('''() => {
          const html=`<section id="p5"><table><tbody><tr><td class="id">1234567890123456789</td><td class="media-links"><div class="media-entry"><button class="media-copy" data-media="HDcFkm3aMAMTH1A.jpg" data-url="https://pbs.twimg.com/media/HDcFkm3aMAMTH1A.jpg"></button></div></td></tr></tbody></table></section>`;
          state.records=MU.parseDiagnose(html);
          state.directory={name:'media',queryPermission:async()=> 'granted',requestPermission:async()=> 'granted',
            getFileHandle:async (name,opts) => {
              if (!opts?.create && !window.__saved[name])throw new DOMException('not found','NotFoundError');
              return {getFile:async()=>({size:window.__saved[name]?.length||0,arrayBuffer:async()=>window.__saved[name].buffer}),
                createWritable:async()=>({write:async bytes=>{window.__saved[name]=bytes},close:async()=>{},abort:async()=>{}})};
            }
          };
          renderDirectory();
        }''')
        status=page.locator('#oneClickResult')
        assert await status.is_hidden()
        # Two adjacent buttons; the result node must follow scanStats, not intervene.
        assert await page.evaluate("""() => {
          const row=document.querySelector('.scan-actions');
          const ids=[...row.children].map(el=>el.id);
          const a=document.querySelector('#scanAndDownload').getBoundingClientRect();
          const b=document.querySelector('#scan').getBoundingClientRect();
          return ids.join(',')==='scanAndDownload,scan,scanStats,oneClickResult'
            && Math.abs(a.y-b.y)<2 && Math.abs(a.height-b.height)<2
            && b.x>=a.right;
        }""")
        # Green: actual file and TXT created.
        await page.locator('#scanAndDownload').click()
        await page.wait_for_function('!state.busy && state.entries.length===1')
        assert await page.locator('#oneClickResult .success').count()==1
        assert '成功 1' in await status.inner_text()
        assert await page.evaluate('Object.keys(window.__saved).length')==1
        # Gray: byte-identical local file and same TXT entry; no changes.
        await page.locator('#scanAndDownload').click()
        await page.wait_for_function("!state.busy && document.querySelector('#oneClickResult .unchanged')", timeout=5000)
        assert '未变更 1' in await status.inner_text(),await status.inner_text()
        # Red: networking fails even though the previous run was green/gray.
        await page.evaluate("window.__mode='fail'")
        await page.locator('#scanAndDownload').click()
        await page.wait_for_function("!state.busy && document.querySelector('#oneClickResult .failure')")
        assert '失败 1' in await status.inner_text(),await status.inner_text()
        assert '503' in await status.get_attribute('title'),await status.get_attribute('title')
        # Gray: same media ID belongs to another tweet and needs manual check.
        await page.evaluate("window.__mode='success';window.__currentId='1234567890123456788'")
        await page.locator('#scanAndDownload').click()
        await page.wait_for_function("!state.busy && document.querySelector('#oneClickResult .unchanged')", timeout=5000)
        assert '未变更 1' in await status.inner_text(),await status.inner_text()
        assert '人工确认' in await status.get_attribute('title')
        # Gray: no media on X page.
        await page.evaluate("window.__media=[]")
        await page.locator('#scanAndDownload').click()
        await page.wait_for_function("!state.busy && document.querySelector('#oneClickResult').hidden", timeout=5000)
        assert await status.is_hidden()
        # Red: absent download directory -> explicit failure.
        await page.evaluate('state.directory=null;renderDirectory()')
        await page.locator('#scanAndDownload').click()
        assert '失败 1' in await status.inner_text()
        assert '请先选择下载目录' in await status.get_attribute('title')
        assert await page.locator('#oneClickResult .failure').count()==1
        # Red partial result: one item written, one fails; show both counts.
        await page.evaluate('''() => {
          window.__mode='partial';window.__saved={};state.entries=[];renderTxt();
          window.__currentId='1234567890123456789';
          window.__media=[{url:'https://pbs.twimg.com/media/HDcFkm3aMAMJVLD?format=jpg&name=large'},
            {url:'https://pbs.twimg.com/media/G4MpFEhXUAAkJ-b?format=jpg&name=large'}];
          const html=`<section id="p5"><table><tbody><tr><td class="id">1234567890123456789</td><td class="media-links"><div class="media-entry"><button class="media-copy" data-media="HDcFkm3aMAMTH1A.jpg" data-url="https://pbs.twimg.com/media/HDcFkm3aMAMTH1A.jpg"></button></div><div class="media-entry"><button class="media-copy" data-media="G4MpFEhXUAAKnTa.jpg" data-url="https://pbs.twimg.com/media/G4MpFEhXUAAKnTa.jpg"></button></div></td></tr></tbody></table></section>`;
          state.records=MU.parseDiagnose(html);
          state.directory={name:'media',queryPermission:async()=> 'granted',requestPermission:async()=> 'granted',
            getFileHandle:async (name,opts) => {
              if (!opts?.create && !window.__saved[name])throw new DOMException('not found','NotFoundError');
              return {getFile:async()=>({size:window.__saved[name]?.length||0,arrayBuffer:async()=>window.__saved[name].buffer}),
                createWritable:async()=>({write:async bytes=>{window.__saved[name]=bytes},close:async()=>{},abort:async()=>{}})};
            }
          };renderDirectory();
        }''')
        await page.locator('#scanAndDownload').click(timeout=5000)
        await page.wait_for_function("!state.busy && document.querySelector('#oneClickResult .failure')",timeout=5000)
        result=await status.inner_text()
        assert '失败 1' in result and '成功 1' in result,result
        assert await page.evaluate('state.entries.length')==1
        # Manual re-scan must not display previous tweet's one-click counts.
        await page.locator('#scan').click()
        await page.wait_for_function('!state.busy && state.tweetId!==""')
        assert await status.is_hidden()
        print('PASS 一键行内计数：按钮齐平 / 成功绿 / 未变更灰 / 失败红 / 无结果隐藏 / 错误提示 / 部分成功与失败同时显示')
        await browser.close()

if __name__ == '__main__':
    asyncio.run(main())
