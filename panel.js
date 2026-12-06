'use strict';
const $ = id => document.getElementById(id);
const MU = globalThis.MediaUtils;
const state = {records: [], missingRecords: [], qualityRecords: [], matches: [], tweetId: '', media: [], directory: null, mediaDirectory: null,
  entries: [], busy: false, lastScanError: ''};

function log(message) {
  const box = $('log');
  const time = new Date().toLocaleTimeString('zh-CN', {hour12:false});
  box.textContent += `\n[${time}] ${message}`;
  if (box.textContent.length > 18000) box.textContent = box.textContent.slice(-16000);
  box.scrollTop = box.scrollHeight;
}
// 操作结果紧跟识别统计，以实际项目数量显示；零项和初始状态不显示。
// 失败详情保留在标题和底部日志，不增加占高度的结果框。
function showOneClickCounts({success=0, failure=0, unchanged=0}={}, detail='') {
  const el=$('oneClickResult');
  el.replaceChildren();
  const items=[['success','成功',success],['failure','失败',failure],['unchanged','未变更',unchanged]]
    .filter(([, ,count])=>Number.isInteger(count) && count>0);
  items.forEach(([kind,label,count],index)=>{
    if(index){const sep=document.createElement('span');sep.className='sep';sep.textContent='·';el.append(sep);}
    const item=document.createElement('span');item.className=kind;
    item.textContent=`${label} ${count}`;
    el.append(item);
  });
  el.title=detail || '';
  el.hidden=!items.length;
}
function showOneClickRunning() {
  const el=$('oneClickResult');el.replaceChildren();
  const span=document.createElement('span');span.className='running';span.textContent='处理中…';
  el.append(span);el.title='';el.hidden=false;
}
function showOneClickError(detail) {
  showOneClickCounts({failure:1},detail);
}
function emptyDownloadSummary() {
  return {ok:0,fail:0,skipped:0,changed:0,unchanged:0,errors:[],skipReasons:[]};
}
function displayDownloadSummary(summary) {
  if (!summary) {showOneClickError('下载未完成');return;}
  const failures=summary.errors.join('；');
  const reason=summary.skipReasons.join('；');
  showOneClickCounts({success:summary.changed,failure:summary.fail,
    unchanged:summary.skipped+summary.unchanged},[failures,reason].filter(Boolean).join('；'));
}
function setBusy(on) {
  state.busy = on;
  for (const id of ['scanAndDownload', 'scan', 'download', 'chooseDir', 'chooseMediaDir', 'diagnoseFile', 'qualityFile', 'clearTxt', 'exportTxt']) {
    $(id).disabled = on;
  }
  updateDownloadButton();
}
function updateDownloadButton() {
  const selected = Array.from(document.querySelectorAll('input.match-check:checked'))
    .map(el => state.matches[Number(el.dataset.index)]).filter(Boolean);
  $('download').disabled = state.busy || !state.directory || !selected.length ||
    (selected.some(match => match.mode === 'upgrade') && !state.mediaDirectory);
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('wtd_media_recovery_local', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('settings');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}
async function dirStorage(key, value, put=false) {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('settings', put ? 'readwrite' : 'readonly');
      const req = put ? tx.objectStore('settings').put(value, key) :
        tx.objectStore('settings').get(key);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
  } finally {db.close();}
}

function renderDirectory() {
  $('dirInfo').textContent = state.directory ? '已选择下载目录：' + state.directory.name : '尚未选择下载目录';
  updateDownloadButton();
}
function renderMediaDirectory() {
  $('mediaDirInfo').textContent = state.mediaDirectory ?
    '已选择旧图目录：' + state.mediaDirectory.name : '尚未选择 WTD media 目录（质量升级必需）';
  updateDownloadButton();
}
function renderTxt() {
  $('txtCount').textContent = `（${state.entries.length} 条）`;
  $('txtPreview').value = MU.formatImportTxt(state.entries);
}
function link(url, text) {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = text;
  return a;
}
function renderMatches() {
  const host = $('matches');
  host.replaceChildren();
  if (!state.matches.length) {
    const p=document.createElement('p'); p.className='hint';
    p.textContent = state.media.length ?
      '当前推文的图片已识别，但诊断报告中找不到前64位相同的缺失图片。' :
      '还没有识别到图片。';
    host.append(p); updateDownloadButton();return;
  }
  const hasSame = state.matches.some(x=>x.sameTweet);
  state.matches.forEach((match,index) => {
    const row = document.createElement('div'); row.className='match';
    const checkbox = document.createElement('input');
    checkbox.type='checkbox'; checkbox.className='match-check';
    checkbox.dataset.index=String(index);
    checkbox.checked=match.sameTweet || !hasSame;
    checkbox.setAttribute('aria-label','选择媒体 '+match.oldFilename);
    checkbox.addEventListener('change',updateDownloadButton);
    const body = document.createElement('div');body.className='match-content';
    const title = document.createElement('div');title.className='match-title';
    title.textContent = (match.mode==='upgrade'?'【质量升级】':'【缺失补录】') + ' ' + match.oldFilename + ' · 归档推文 ' + (match.tweetId||'未定位');
    const detail = document.createElement('div');detail.className='meta';
    detail.className += match.sameTweet ? ' same':' other';
    detail.textContent = (match.sameTweet ? '当前原帖 · ' : '同媒体 ID，属于报告中的另一条推文 · ')
      + '媒体数字 ID：' + match.mediaId;
    if (match.mode==='upgrade') detail.textContent += ' · 当前本地文件：'+match.localFilename;
    body.append(title,detail,link(match.oldUrl, '旧快照 URL：'+match.oldUrl),
      link(match.currentUrl,'当前 X URL：'+match.currentUrl));
    row.append(checkbox,body);host.append(row);
  });
  updateDownloadButton();
}

// 此函数在用户的 X 页面内部执行，不请求私有 API、不更改页面。
function scanTweetInPage() {
  const tweetId = location.pathname.match(/\/status\/(\d{5,25})(?:\/|$)/)?.[1] || '';
  if (!tweetId) return {error:'当前标签页不是具体推文的 /status/ID 页面。'};
  const articles = Array.from(document.querySelectorAll('article[data-testid="tweet"], article'));
  const sameStatus = anchor => {
    const href = anchor?.getAttribute('href') || '';
    const found = href.match(/\/status\/(\d{5,25})(?:\/|\?|$)/);
    return Boolean(found && found[1] === tweetId);
  };
  // 只扫描这条原帖自己的 article，避免读进回复列表中其他人的图片。
  const article = articles.find(a => Array.from(a.querySelectorAll('a time'))
    .some(time => sameStatus(time.closest('a')))) ||
    articles.find(a => Array.from(a.querySelectorAll('a[href*="/status/"]'))
      .some(a2 => sameStatus(a2) && a2.querySelector('time')));
  if (!article) {
    return {tweetId, error:'找不到当前原帖的文章节点。请确保推文正文已加载，若刚切换页面请稍后再点击识别。'};
  }
  const urlMap = new Map();
  function add(raw) {
    if (typeof raw !== 'string') return;
    try {
      const u = new URL(raw, location.href);
      if (u.protocol !== 'https:' || u.hostname !== 'pbs.twimg.com' ||
          !u.pathname.startsWith('/media/')) return;
      // 源图片同一 stem 可能有 small / large 等多个 URL，优先保留尺寸较大的。
      const stem = u.pathname.split('/').pop();
      const order = {orig:5,large:4,medium:3,small:2,thumb:1};
      const score = order[u.searchParams.get('name')] || 0;
      const old=urlMap.get(stem);
      if (!old || score > old.score) urlMap.set(stem,{url:u.href,score});
    } catch (_) { /* 非 URL 忽略 */ }
  }
  for (const img of article.querySelectorAll('img')) {
    add(img.currentSrc);add(img.src);add(img.getAttribute('src'));
    const srcset = img.getAttribute('srcset') || '';
    for (const u of srcset.match(/https?:\/\/[^,\s]+/g) || []) add(u);
  }
  // 只有正文 article 内的图片链接才加入，防止全页其它推文混入。
  for (const a of article.querySelectorAll('a[href]')) add(a.href);
  return {tweetId, media:Array.from(urlMap.values(),x=>({url:x.url})),
    articleCount:articles.length};
}

// 面板属于单独的 Chrome popup 窗口，不能用 currentWindow 查询目标：
// 每次识别都从最近操作的普通浏览器窗口读取当前活动标签页。
// 这样在同一个面板里连续切换推文、甚至关闭前一条推文后，仍可正确识别。
async function resolveCurrentTweetTab() {
  const browserWindow = await chrome.windows.getLastFocused({
    populate: true,
    windowTypes: ['normal']
  });
  const tab = (browserWindow?.tabs || []).find(candidate => candidate.active);
  if (!tab || !Number.isInteger(tab.id)) {
    throw new Error('没有找到正常浏览器窗口的活动标签页，请先打开 X 推文页面。');
  }
  const url = tab.url || tab.pendingUrl || '';
  if (!/^https:\/\/(?:x\.com|twitter\.com)\/[^#]*\/status\/\d{5,25}(?:[/?#]|$)/i.test(url)) {
    throw new Error('当前活动标签页不是 X 推文详情页。请切到想恢复的那条 /status/ID 推文后重新点击识别。');
  }
  return tab;
}

async function scan({manageBusy=true}={}) {
  state.lastScanError='';
  // 手动识别新推文时清理上一条推文的一键结果；一键流程自己管理状态。
  if (manageBusy) showOneClickCounts();
  $('scanStats').textContent='';
  if (!state.records.length) {state.lastScanError='请先导入缺失媒体和/或旧高清地址失效报告。';log(state.lastScanError);return false;}
  if (manageBusy) setBusy(true);
  state.matches=[];state.media=[];state.tweetId='';
  renderMatches();
  try {
    const tab=await resolveCurrentTweetTab();
    $('tweetInfo').textContent='正在识别：'+tab.url;
    const executed = await chrome.scripting.executeScript({target:{tabId:tab.id},func:scanTweetInPage});
    const data=executed?.[0]?.result;
    if (!data || data.error) throw new Error(data?.error || '没有得到图片扫描结果。');
    state.tweetId=data.tweetId;
    state.media=data.media || [];
    state.matches=MU.matchMedia(state.records,state.media,state.tweetId);
    $('tweetInfo').textContent=`原推文：https://x.com/i/status/${state.tweetId}`;
    $('scanStats').textContent=`识别到 ${state.media.length} 张图片 · 缺失 ${state.matches.filter(x=>x.mode!=='upgrade').length} · 待升级 ${state.matches.filter(x=>x.mode==='upgrade').length}`;
    renderMatches();
    const own=state.matches.filter(m=>m.sameTweet).length;
    log(`已识别原帖 ${state.tweetId}：页面图片 ${state.media.length} 张，匹配旧 URL ${state.matches.length} 条（属于这条推文的 ${own} 条）。`);
    if (!state.media.length) log('提示：X 可能未加载图片，或图片在其他推文/引用卡片中。');
    return true;
  } catch(e){state.lastScanError=e.message;state.matches=[];state.media=[];renderMatches();log('识别失败：'+e.message);return false;}
  finally {if(manageBusy) setBusy(false);}
}

function imageSignatureOk(bytes) {
  if (bytes.length < 100) return false;
  if (bytes[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff) return true;
  if (bytes[0]===0x89 && bytes[1]===0x50 && bytes[2]===0x4e && bytes[3]===0x47) return true;
  if (bytes[0]===0x47 && bytes[1]===0x49 && bytes[2]===0x46 && bytes[3]===0x38) return true;
  if (bytes[0]===0x52 && bytes[1]===0x49 && bytes[2]===0x46 &&
      bytes[8]===0x57 && bytes[9]===0x45 && bytes[10]===0x42 && bytes[11]===0x50) return true;
  // AVIF / HEIF 的 ISO BMFF ftyp box。
  if (bytes[4]===0x66 && bytes[5]===0x74 && bytes[6]===0x79 && bytes[7]===0x70) return true;
  return false;
}
async function fetchPhoto(match) {
  let lastError = '';
  for (const size of ['orig','large']) {
    const url=MU.downloadUrl(match.currentUrl,match.oldUrl,size);
    if (!url) throw new Error('无法构造当前图片下载地址。');
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),30000);
    try {
      const response=await fetch(url,{method:'GET',credentials:'include',cache:'no-store',signal:controller.signal});
      if (!response.ok) throw new Error('HTTP '+response.status);
      const buffer=await response.arrayBuffer();
      const bytes=new Uint8Array(buffer);
      if (!imageSignatureOk(bytes)) throw new Error('响应不是可识别的图片文件');
      return {bytes, url, size};
    } catch(e) {lastError=`${size}：${e.message}`;log(`  ${match.oldFilename} 下载 ${size} 失败：${e.message}`);}
    finally {clearTimeout(timer);}
  }
  throw new Error('orig、large 均无法下载。最后一次：'+lastError);
}
async function sameBytes(a,b) {
  if (a.byteLength!==b.byteLength) return false;
  const [h1,h2]=await Promise.all([crypto.subtle.digest('SHA-256',a),crypto.subtle.digest('SHA-256',b)]);
  const x=new Uint8Array(h1),y=new Uint8Array(h2);
  return x.every((value,i)=>value===y[i]);
}
async function imageScore(blob) {
  try {
    const bitmap=await createImageBitmap(blob);
    try {return [bitmap.width*bitmap.height, blob.size];}
    finally {bitmap.close();}
  }catch(e) {throw new Error('无法读取图片像素尺寸：'+e.message);}
}
async function loadOldMedia(match) {
  const name=match.localFilename;
  if (!/^[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp|gif|avif)$/i.test(name))
    throw new Error('高清诊断报告中的本地文件名无效。');
  if (!state.mediaDirectory) throw new Error('请先单独选择 WTD 的 media 目录，用于读取旧图进行质量比较。');
  try {return await (await state.mediaDirectory.getFileHandle(name,{create:false})).getFile();}
  catch(e) {throw new Error('WTD media 目录中找不到报告记录的旧文件 '+name+'：'+e.message);}
}
async function upgradeCandidate(match,bytes,oldFile) {
  const newBlob=new Blob([bytes]);
  const oldScore=await imageScore(oldFile);
  const newScore=await imageScore(newBlob);
  if (newScore[0]<oldScore[0] || (newScore[0]===oldScore[0] && newScore[1]<=oldScore[1])) {
    return {skip:true,reason:`质量未提升：旧 ${oldScore[0]}像素/${oldScore[1]}字节，新 ${newScore[0]}像素/${newScore[1]}字节`};
  }
  // WTD 的文件名是原始文件内容 SHA256 前24位；不要直接覆盖旧图。
  const digest=await crypto.subtle.digest('SHA-256',bytes.buffer);
  const hash=Array.from(new Uint8Array(digest)).map(v=>v.toString(16).padStart(2,'0')).join('');
  const ext=(match.oldFilename.match(/\.(jpe?g|png|webp|gif|avif)$/i)||[])[1]?.toLowerCase()||'jpg';
  // 始终按字节签名校验实际格式，避免 URL 的扩展名与下载结果不一致。
  const actualExt=bytes[0]===0xff&&bytes[1]===0xd8?'jpg':
    bytes[0]===0x89&&bytes[1]===0x50?'png':
    bytes[0]===0x47&&bytes[1]===0x49?'gif':
    bytes[0]===0x52&&bytes[1]===0x49?'webp':ext;
  const filename=hash.slice(0,24)+'.'+actualExt;
  const save=await saveSafely(state.directory,filename,bytes);
  return {skip:false, filename, save, oldScore, newScore};
}
async function saveSafely(directory,filename,bytes) {
  if (!/^[A-Za-z0-9_-]+\.(?:jpe?g|png|webp|gif|avif)$/i.test(filename))
    throw new Error('旧媒体文件名不安全，拒绝写入：'+filename);
  try {
    const existing = await directory.getFileHandle(filename,{create:false});
    const file = await existing.getFile();
    if (file.size) {
      if (await sameBytes(await file.arrayBuffer(),bytes.buffer)) return '已存在且内容相同';
      throw new Error('同名文件已存在，但内容不同；为保护现有归档，拒绝覆盖');
    }
    // 空文件视为未完成的占位文件，可写入真实图像。
  } catch(e) {
    if (e.name !== 'NotFoundError') throw e;
  }
  const handle = await directory.getFileHandle(filename,{create:true});
  const writer = await handle.createWritable();
  try {await writer.write(bytes);await writer.close();}
  catch(e) {try{await writer.abort();}catch(_){}throw e;}
  return '已保存';
}
async function appendEntry(media,url,upgrade=false) {
  const found=state.entries.find(x=>x.url===url);
  if (found) {
    if (found.media!==media || Boolean(found.upgrade)!==Boolean(upgrade)) throw new Error('临时 TXT 中相同 URL 已有不同补录条目，未更改。');
    return '临时清单已存在';
  }
  state.entries.push({media,url,upgrade});
  try {await chrome.storage.local.set({temporaryEntries:state.entries});}
  catch(e){state.entries.pop();throw e;}
  renderTxt();
  return '已加入临时 TXT';
}
async function downloadSelected({manageBusy=true, selectedMatches=null, preauthorized=false}={}) {
  const selected=selectedMatches || Array.from(document.querySelectorAll('input.match-check:checked'))
    .map(el=>state.matches[Number(el.dataset.index)]).filter(Boolean);
  if (!selected.length || !state.directory) return emptyDownloadSummary();
  const upgrades = selected.some(match => match.mode === 'upgrade');
  if (!preauthorized) {
    try {
      await ensureDirectoryPermission(state.directory,'readwrite');
      if (upgrades) {
        if (!state.mediaDirectory) throw new Error('质量升级需要先选择 WTD media 目录。');
        await ensureDirectoryPermission(state.mediaDirectory,'read');
      }
    } catch(e){log('目录授权失败：'+e.message);const r=emptyDownloadSummary();r.fail=1;r.errors.push(e.message);return r;}
  } else if (upgrades && !state.mediaDirectory) {
    log('质量升级需要先选择 WTD media 目录，本次未下载。');const r=emptyDownloadSummary();r.fail=1;r.errors.push('质量升级需要先选择 WTD media 目录');return r;
  }
  if (manageBusy) setBusy(true);
  let ok=0,fail=0,skipped=0,changed=0,unchanged=0;
  const errors=[],skipReasons=[];
  try {
    for (const match of selected) {
      try {
        // 质量升级先读已有图片；若旧文件不存在，不下载无用候选图片。
        const oldFile=match.mode==='upgrade' ? await loadOldMedia(match) : null;
        const downloaded=await fetchPhoto(match);
        if (match.mode==='upgrade') {
          const result=await upgradeCandidate(match,downloaded.bytes,oldFile);
          if (result.skip) {skipped++;skipReasons.push(result.reason);log(`无需升级：${match.localFilename} · ${result.reason}`);continue;}
          const recordResult=await appendEntry(result.filename,match.oldUrl,true);
          log(`质量升级：${match.localFilename} → ${result.filename}（${downloaded.size}）· ${result.save} · ${recordResult}`);
          if (result.save==='已保存' || recordResult==='已加入临时 TXT') changed++;else unchanged++;
        } else {
          const result=await saveSafely(state.directory,match.oldFilename,downloaded.bytes);
          const recordResult=await appendEntry(match.oldFilename,match.oldUrl,false);
          log(`缺失补录：${match.oldFilename}（${downloaded.size}）· ${result} · ${recordResult}`);
          if (result==='已保存' || recordResult==='已加入临时 TXT') changed++;else unchanged++;
        }
        ok++;
      }catch(e){log(`失败：${match.oldFilename}（推文 ${match.tweetId}）：${e.message}`);fail++;errors.push(`${match.oldFilename}：${e.message}`);}
    }
    log(`完成：成功 ${ok}，失败 ${fail}。临时 TXT 共 ${state.entries.length} 条。`);
    return {ok,fail,skipped,changed,unchanged,errors,skipReasons};
  } finally {if(manageBusy) setBusy(false);}
}

// 一键操作必须在最初的用户点击过程中申请目录授权：
// 如果先异步读取 X 页面，Chrome 可能因用户手势已失效而拒绝授权。
async function ensureDirectoryPermission(handle,mode) {
  let permission=await handle.queryPermission({mode});
  if (permission!=='granted') permission=await handle.requestPermission({mode});
  if (permission!=='granted') throw new Error(mode==='readwrite'?'尚未授予下载目录写入权限。':'尚未授予 WTD media 目录读取权限。');
}
async function scanAndDownload() {
  if (state.busy) return;
  showOneClickRunning();
  if (!state.records.length) {
    const why='请先导入缺失媒体和/或旧高清地址失效报告。';
    log(why);showOneClickError(why);return;
  }
  if (!state.directory) {
    const why='请先选择下载目录，再使用一键识别匹配并下载。';
    log(why);showOneClickError(why);return;
  }
  setBusy(true);
  try {
    // 授权必须紧跟用户点击，避免扫描页面后失去 Chrome 的用户手势权限。
    try {
      await ensureDirectoryPermission(state.directory,'readwrite');
      if (state.mediaDirectory) await ensureDirectoryPermission(state.mediaDirectory,'read');
    } catch(e) {
      log('一键操作目录授权失败：'+e.message);
      showOneClickError(e.message);
      return;
    }
    const scanned=await scan({manageBusy:false});
    if (!scanned) {
      showOneClickError(state.lastScanError);
      return;
    }
    const selected=Array.from(document.querySelectorAll('input.match-check:checked'))
      .map(el=>state.matches[Number(el.dataset.index)]).filter(Boolean);
    if (!selected.length) {
      log('一键操作：当前推文没有自动选中的匹配图片，无需下载。');
      showOneClickCounts({unchanged:state.matches.length},state.media.length?'没有自动选中的匹配媒体':'页面没有识别到图片');
      return;
    }
    // 其它推文的同媒体 ID 匹配必须保留人工确认。
    const verified=selected.filter(match=>match.sameTweet && match.tweetId===state.tweetId);
    if (!verified.length) {
      log('一键操作：只有其它推文的同媒体 ID 匹配项；请人工检查并使用原下载按钮。');
      showOneClickCounts({unchanged:selected.length},'需人工确认其它推文的匹配');
      return;
    }
    if (verified.some(match=>match.mode==='upgrade') && !state.mediaDirectory) {
      const why='有质量升级媒体，需先选择 WTD media 目录；本次未下载。';
      log('一键操作：'+why);
      showOneClickError(why);
      return;
    }
    log('一键操作：准备下载当前推文已匹配的 '+verified.length+' 项媒体。');
    const summary=await downloadSelected({manageBusy:false,selectedMatches:verified,preauthorized:true});
    displayDownloadSummary(summary);
  } catch(e) {
    log('一键操作失败：'+e.message);
    showOneClickError(e.message);
  } finally {setBusy(false);}
}

function exportTxt() {
  if (!state.entries.length) {log('临时 TXT 为空，没有内容可导出。');return;}
  const text='\ufeff'+MU.formatImportTxt(state.entries);
  const blob=new Blob([text],{type:'text/plain;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download='media_import.txt';
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
  log(`已请求保存 media_import.txt（${state.entries.length} 条），请在浏览器下载记录中查看。`);
}
async function copyTxt() {
  if (!state.entries.length) {log('临时 TXT 为空。');return;}
  const contents=MU.formatImportTxt(state.entries);
  try {await navigator.clipboard.writeText(contents);log('已复制整份补录 TXT 到剪贴板。');}
  catch(e){$('txtPreview').focus();$('txtPreview').select();
    try {document.execCommand('copy');log('已复制 TXT。');}
    catch(_){log('复制失败，请手动选中预览框复制。');}}
}
async function clearTxt() {
  if (!state.entries.length) return;
  if (!confirm(`确定清空 ${state.entries.length} 条临时补录记录吗？这不会删除已保存的图片，也不会改动 WTD 归档。`)) return;
  try {await chrome.storage.local.set({temporaryEntries:[]});state.entries=[];renderTxt();log('临时 TXT 已清空；媒体文件未删除。');}
  catch(e){log('无法清空：'+e.message);}
}
async function chooseDirectory() {
  if (!window.showDirectoryPicker) {log('当前 Chrome 不支持选择文件夹的 File System Access API。');return;}
  try {
    // 直接响应按钮用户手势，不预先 await 其他异步任务。
    const handle=await window.showDirectoryPicker({mode:'readwrite'});
    await dirStorage('mediaDirectory',handle,true);
    state.directory=handle;
    renderDirectory();
    log('已选择下载目录：'+handle.name+'。扩展会记住该目录；以后权限失效时需重新授权。');
  }catch(e) {if (e.name!=='AbortError') log('选择下载目录失败：'+e.message);}
}
async function chooseMediaDirectory() {
  if (!window.showDirectoryPicker) {log('当前 Chrome 不支持选择文件夹的 File System Access API。');return;}
  try {
    // 单独选择 WTD 归档中现有 media 文件夹。它只用于读取旧图，绝不写入或修改。
    const handle=await window.showDirectoryPicker({mode:'read'});
    await dirStorage('mediaReadDirectory',handle,true);
    state.mediaDirectory=handle;
    renderMediaDirectory();
    log('已选择用于质量比较的 WTD media 目录：'+handle.name+'（只读）。');
  }catch(e) {if (e.name!=='AbortError') log('选择 WTD media 目录失败：'+e.message);}
}
async function readDiagnose(ev) {
  const file=ev.target.files?.[0];
  if (!file) return;
  setBusy(true);
  try {
    const contents=await file.text();
    const records=MU.parseDiagnose(contents);
    await chrome.storage.local.set({diagnoseData:{fileName:file.name,records,at:new Date().toISOString()}});
    state.missingRecords=records;
    state.records=MU.mergeReports(state.missingRecords,state.qualityRecords);
    state.matches=[];state.media=[];state.tweetId='';
    $('reportInfo').textContent=`已加载：${file.name} · 可识别图片媒体记录 ${records.length} 条`;
    $('scanStats').textContent='';renderMatches();
    log(`成功导入报告：${file.name}。其中可解码 /media/ 图片 ${records.length} 条；视频等其它媒体未纳入本版自动匹配。`);
  } catch(e) {log('报告导入失败，原有记录保持不变：'+e.message);}
  finally {ev.target.value='';setBusy(false);}
}
async function readQualityReport(ev) {
  const file=ev.target.files?.[0];
  if (!file) return;
  setBusy(true);
  try {
    const records=MU.parseQualityReport(await file.text());
    await chrome.storage.local.set({qualityData:{fileName:file.name,records,at:new Date().toISOString()}});
    state.qualityRecords=records;
    state.records=MU.mergeReports(state.missingRecords,state.qualityRecords);
    state.matches=[];state.media=[];state.tweetId='';
    $('qualityInfo').textContent=`已加载：${file.name} · 可匹配的已归档图片 ${records.length} 条`;
    renderMatches();
    log(`已导入旧高清地址失效报告：${records.length} 条；识别时优先 diagnose 缺失媒体。`);
  }catch(e){log('高清地址失效报告导入失败，旧记录保持不变：'+e.message);}
  finally{ev.target.value='';setBusy(false);}
}
async function bootstrap() {
  $('scanAndDownload').addEventListener('click',scanAndDownload);
  $('scan').addEventListener('click',()=>scan());
  $('download').addEventListener('click',()=>downloadSelected());
  $('chooseDir').addEventListener('click',chooseDirectory);
  $('chooseMediaDir').addEventListener('click',chooseMediaDirectory);
  $('diagnoseFile').addEventListener('change',readDiagnose);
  $('qualityFile').addEventListener('change',readQualityReport);
  $('exportTxt').addEventListener('click',exportTxt);
  $('copyTxt').addEventListener('click',copyTxt);
  $('clearTxt').addEventListener('click',clearTxt);
  try {
    const stored=await chrome.storage.local.get({diagnoseData:null,qualityData:null,temporaryEntries:[]});
    if (stored.diagnoseData?.records?.length) {
      state.missingRecords=stored.diagnoseData.records;
      $('reportInfo').textContent=`已加载：${stored.diagnoseData.fileName} · 图片记录 ${state.missingRecords.length} 条`;
    }
    if (stored.qualityData?.records?.length) {
      state.qualityRecords=stored.qualityData.records;
      $('qualityInfo').textContent=`已加载：${stored.qualityData.fileName} · 图片记录 ${state.qualityRecords.length} 条`;
    }
    state.records=MU.mergeReports(state.missingRecords,state.qualityRecords);
    state.entries=Array.isArray(stored.temporaryEntries)?stored.temporaryEntries:[];
    renderTxt();
    try {state.directory=await dirStorage('mediaDirectory');}
    catch(e){log('恢复下载目录选择失败：'+e.message);}
    try {state.mediaDirectory=await dirStorage('mediaReadDirectory');}
    catch(e){log('恢复 WTD media 目录选择失败：'+e.message);}
    renderDirectory();
    renderMediaDirectory();
    $('tweetInfo').textContent='每次点击识别时自动读取最新活动的 X 推文标签页，不锁定旧标签页。';
    log('已恢复本地报告、文件夹选择和临时 TXT。');
  }catch(e){log('启动读取本地设置失败：'+e.message);}
}
bootstrap();
