import asyncio, pathlib
from playwright.async_api import async_playwright
BASE=pathlib.Path(__file__).resolve().parents[1]
ID='1234567890123456789'
OLD1='https://pbs.twimg.com/media/HDcFkm3aMAMTH1A.jpg'
NEW1='https://pbs.twimg.com/media/HDcFkm3aMAMJVLD?format=jpg&name=large'
NEW2='https://pbs.twimg.com/media/G4MpFEhXUAAkJ-b?format=jpg&name=large'

async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox'])
  page=await browser.new_page()
  source=(BASE/'panel.js').read_text(encoding='utf8')
  func='function scanTweetInPage() {'+source.split('function scanTweetInPage() {',1)[1].split('\n// 面板属于单独的 Chrome popup 窗口',1)[0]
  await page.set_content(f'''<html><body>
  <article data-testid="tweet"><a href="/username/status/{ID}"><time>today</time></a><img src="{NEW1}"></article>
  <article data-testid="tweet"><a href="/other/status/1234567890123456788"><time>today</time></a><img src="{NEW2}"></article>
  </body></html>''')
  result=await page.evaluate('''({func})=>{
    const f=new Function('location','document','return ('+func+')()');
    return f({pathname:'/username/status/IDPLACEHOLDER',href:'https://x.com/username/status/IDPLACEHOLDER'},document);
  }'''.replace('IDPLACEHOLDER',ID),{'func':func})
  assert result['tweetId']==ID,result
  assert len(result['media'])==1 and result['media'][0]['url']==NEW1,result

  # 在 about:blank 注入真实 panel 的 HTML 和 JS，模拟 Chrome 本地存储与 X 标签页。
  await page.set_content((BASE/'panel.html').read_text(encoding='utf8'))
  await page.evaluate('''() => {
    window.__local={};
    Object.assign(window.chrome, {
      storage:{local:{get:async defaults=>({...defaults,...window.__local}),set:async values=>{Object.assign(window.__local,values)}}},
      windows:{getLastFocused:async options=>({type:'normal',tabs:[{id:200,active:true,url:'https://x.com/username/status/1234567890123456789'}]})},
      scripting:{executeScript:async()=>[{result:{tweetId:'1234567890123456789',media:[{url:'https://pbs.twimg.com/media/HDcFkm3aMAMJVLD?format=jpg&name=large'}]}}]}
    });
  }''')
  await page.add_script_tag(path=str(BASE/'media_utils.js'))
  await page.add_script_tag(path=str(BASE/'panel.js'))
  await page.locator('#diagnoseFile').set_input_files(str(BASE/'tests/diagnose_fixture.html'))
  await page.wait_for_function('document.querySelector("#reportInfo").textContent.includes("2 条")')
  await page.evaluate('''async ()=>await scan()''')
  await page.wait_for_function('document.querySelectorAll(".match").length===1')
  assert await page.locator('.match .match-title').inner_text()=='HDcFkm3aMAMTH1A.jpg · 归档推文 '+ID
  output=await page.evaluate('''async ()=>{
    const img=new Uint8Array(600);img.set([0xff,0xd8,0xff,0xe0]);
    const requests=[],saved={};const oldFetch=window.fetch;
    window.fetch=async url=>{
      requests.push(url);
      if (url.endsWith('name=orig'))return new Response('',{status:404});
      return new Response(img,{status:200,headers:{'content-type':'image/jpeg'}});
    };
    state.directory={name:'media',queryPermission:async()=> 'granted',
      getFileHandle:async(name,opts)=>{
        if(!opts?.create && !saved[name])throw new DOMException('not found','NotFoundError');
        return {createWritable:async()=>({write:async data=>{saved[name]=data},close:async()=>{},abort:async()=>{}}),
        getFile:async()=>({size:saved[name]?.byteLength||0,arrayBuffer:async()=>saved[name].buffer})};
      }};
    await downloadSelected();window.fetch=oldFetch;
    return {requests,files:Object.keys(saved),entries:state.entries,preview:document.querySelector('#txtPreview').value};
  }''')
  assert len(output['requests'])==2,output
  assert output['requests'][0].endswith('name=orig') and output['requests'][1].endswith('name=large'),output
  assert output['files']==['HDcFkm3aMAMTH1A.jpg'],output
  assert output['entries']==[{'media':'HDcFkm3aMAMTH1A.jpg','url':OLD1}],output
  assert output['preview'].startswith('media=HDcFkm3aMAMTH1A.jpg\nurl='+OLD1),output
  await browser.close()
  print('PASS 浏览器模拟：仅识别原帖图片 / diagnose 第⑤页解析 / 64位匹配 / orig失败回退large / 旧名保存 / TXT记录')

if __name__=='__main__':asyncio.run(main())
