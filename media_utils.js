/* Chrome 扩展和 Node 单元测试共用的纯函数。*/
(function (root) {
  'use strict';
  const FORMATS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif']);
  function validMediaUrl(raw) {
    try {
      const u = new URL(raw);
      return u.protocol === 'https:' && u.hostname.toLowerCase() === 'pbs.twimg.com'
        && u.pathname.startsWith('/media/');
    } catch (_) {return false;}
  }
  function parseImageUrl(raw) {
    if (!validMediaUrl(raw)) return null;
    const u = new URL(raw);
    let part;
    try {part = decodeURIComponent(u.pathname.split('/').pop() || '');}
    catch (_) {return null;}
    // 旧式：ID.jpg:large；现代：ID?format=jpg&name=large。
    part = part.replace(/:(?:thumb|small|medium|large|orig|4096x4096)$/i, '');
    const m = part.match(/^([A-Za-z0-9_-]+)(?:\.(jpe?g|png|webp|gif|avif))?$/i);
    if (!m) return null;
    const stem = m[1];
    const queryFormat = (u.searchParams.get('format') || '').toLowerCase();
    const pathFormat = (m[2] || '').toLowerCase();
    const format = (FORMATS.has(queryFormat) && queryFormat) || pathFormat || '';
    // URL-safe Base64 是 6 bit/字符：媒体 Snowflake 编码在前 8 字节。
    if (!/^[A-Za-z0-9_-]{11,32}$/.test(stem)) return null;
    let bytes;
    try {
      const encoded = stem.replace(/-/g, '+').replace(/_/g, '/');
      const bin = atob(encoded + '='.repeat((4 - encoded.length % 4) % 4));
      bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    } catch (_) {return null;}
    if (bytes.length < 8) return null;
    const hex = Array.from(bytes.subarray(0, 8), b => b.toString(16).padStart(2, '0')).join('');
    return {url: u.href, stem, format, mediaIdHex: hex, mediaId: BigInt('0x' + hex).toString()};
  }
  function originalFilename(rawUrl) {
    const parsed = parseImageUrl(rawUrl);
    if (!parsed) return '';
    let name = parsed.stem + '.' + (parsed.format || 'jpg');
    if (!/^[A-Za-z0-9_-]+\.(?:jpe?g|png|webp|gif|avif)$/i.test(name)) return '';
    return name;
  }
  function downloadUrl(currentUrl, oldUrl, size) {
    const current = parseImageUrl(currentUrl);
    const old = parseImageUrl(oldUrl);
    if (!current || !old || (size !== 'orig' && size !== 'large')) return '';
    // 要恢复旧文件名的格式，优先请求旧 URL 所用图片格式；当前 URL 格式为后备。
    const format = old.format || current.format || 'jpg';
    return 'https://pbs.twimg.com/media/' + encodeURIComponent(current.stem) +
      '?format=' + encodeURIComponent(format) + '&name=' + size;
  }
  function parseDiagnose(htmlText) {
    const doc = new DOMParser().parseFromString(htmlText, 'text/html');
    const panel = doc.querySelector('section#p5');
    if (!panel) throw new Error('没有找到 diagnose 第⑤「缺失媒体」分页；请使用含媒体分页的诊断报告。');
    const results = [];
    const seen = new Set();
    for (const tr of panel.querySelectorAll('tr')) {
      const idText = tr.querySelector('td.id')?.textContent?.trim() || '';
      const tweetId = idText.match(/^\d{5,25}/)?.[0] || '';
      if (!tweetId) continue;
      for (const entry of tr.querySelectorAll('.media-entry')) {
        const button = entry.querySelector('button.media-copy[data-url]');
        if (!button) continue;
        const oldUrl = button.dataset.url || '';
        const parsed = parseImageUrl(oldUrl);
        // 本版只支持 pbs.twimg.com/media 图片；视频、缩略图不会误当作图片。
        if (!parsed) continue;
        const key = tweetId + '\u0000' + oldUrl;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({tweetId, oldUrl, mode:'missing', mediaId: parsed.mediaId,
          mediaIdHex: parsed.mediaIdHex, oldFilename: originalFilename(oldUrl),
          kind: entry.querySelector('strong')?.textContent?.trim() || '图片'});
      }
    }
    return results;
  }
  function parseQualityReport(htmlText) {
    const doc = new DOMParser().parseFromString(htmlText, 'text/html');
    const panel = doc.querySelector('section#quality-media');
    if (!panel) throw new Error('不是质量升级脚本生成的「旧图床高清地址失效」诊断 HTML。');
    const records = [];
    const seen = new Set();
    for (const tr of panel.querySelectorAll('tr[data-tweet-id]')) {
      const tweetId = tr.dataset.tweetId || '';
      for (const entry of tr.querySelectorAll('.media-entry')) {
        const button = entry.querySelector('button.media-copy[data-url][data-media]');
        if (!button) continue;
        const oldUrl = button.dataset.url || '';
        const localFilename = button.dataset.media || '';
        const parsed = parseImageUrl(oldUrl);
        if (!parsed || !/^[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp|gif|avif)$/i.test(localFilename)) continue;
        const key = oldUrl + '\u0000' + tweetId;
        if (seen.has(key)) continue;
        seen.add(key);
        records.push({tweetId, oldUrl, oldFilename:originalFilename(oldUrl),
          localFilename, mode:'upgrade', mediaId:parsed.mediaId,
          mediaIdHex:parsed.mediaIdHex, kind:'质量升级'});
      }
    }
    return records;
  }
  function mergeReports(missingRecords, qualityRecords) {
    // 先诊断缺失，再考虑质量升级；即使两份报告出现同 URL 也不把缺失项覆盖。
    const seen = new Set();
    const out = [];
    for (const record of [...(missingRecords || []), ...(qualityRecords || [])]) {
      if (!record || !record.oldUrl || seen.has(record.oldUrl)) continue;
      seen.add(record.oldUrl);
      out.push(record);
    }
    return out;
  }
  function matchMedia(records, current, targetTweetId) {
    const currentById = new Map();
    for (const item of current || []) {
      const parsed = parseImageUrl(item.url || item);
      if (parsed && !currentById.has(parsed.mediaIdHex)) currentById.set(parsed.mediaIdHex, parsed);
    }
    const matches = [];
    for (const old of records || []) {
      const newer = currentById.get(old.mediaIdHex);
      if (newer) matches.push({...old, currentUrl: newer.url,
        sameTweet: old.tweetId === targetTweetId});
    }
    return matches.sort((a,b) => (Number(b.sameTweet)-Number(a.sameTweet)) ||
      a.tweetId.localeCompare(b.tweetId) || a.oldFilename.localeCompare(b.oldFilename));
  }
  function formatImportTxt(records) {
    return (records || []).map(x => 'media=' + x.media + '\nurl=' + x.url + (x.upgrade ? '\nupgrade=true' : '')).join('\n\n') +
      (records?.length ? '\n' : '');
  }
  const api = {parseImageUrl, originalFilename, downloadUrl, parseDiagnose, parseQualityReport, mergeReports, matchMedia, formatImportTxt};
  root.MediaUtils = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
