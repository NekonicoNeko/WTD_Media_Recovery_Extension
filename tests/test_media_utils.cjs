const assert = require('node:assert/strict');
const U=require('../media_utils.js');
const old1='https://pbs.twimg.com/media/HDcFkm3aMAMTH1A.jpg';
const new1='https://pbs.twimg.com/media/HDcFkm3aMAMJVLD?format=jpg&name=large';
const old2='https://pbs.twimg.com/media/G4MpFEhXUAAKnTa.jpg';
const new2='https://pbs.twimg.com/media/G4MpFEhXUAAkJ-b?format=jpg&name=large';
assert.equal(U.parseImageUrl(old1).mediaIdHex,U.parseImageUrl(new1).mediaIdHex);
assert.equal(U.parseImageUrl(old2).mediaIdHex,U.parseImageUrl(new2).mediaIdHex);
assert.notEqual(U.parseImageUrl(old1).mediaIdHex,U.parseImageUrl(old2).mediaIdHex);
assert.equal(U.originalFilename(old1),'HDcFkm3aMAMTH1A.jpg');
assert.equal(U.originalFilename('https://pbs.twimg.com/media/HDcFkm3aMAMTH1A?format=jpg&name=large'),'HDcFkm3aMAMTH1A.jpg');
assert.equal(U.downloadUrl(new1,old1,'orig'),'https://pbs.twimg.com/media/HDcFkm3aMAMJVLD?format=jpg&name=orig');
assert.equal(U.downloadUrl(new1,old1,'large'),'https://pbs.twimg.com/media/HDcFkm3aMAMJVLD?format=jpg&name=large');
assert.equal(U.parseImageUrl('https://not-twitter.example/media/HDcFkm3aMAMTH1A.jpg'),null);
const rec=[{tweetId:'1234567890123456789',oldUrl:old1,oldFilename:'HDcFkm3aMAMTH1A.jpg',mediaIdHex:U.parseImageUrl(old1).mediaIdHex,mediaId:U.parseImageUrl(old1).mediaId},
 {tweetId:'1234567890123456788',oldUrl:old2,oldFilename:'G4MpFEhXUAAKnTa.jpg',mediaIdHex:U.parseImageUrl(old2).mediaIdHex,mediaId:U.parseImageUrl(old2).mediaId}];
const matched=U.matchMedia(rec,[{url:new1},{url:new2}],'1234567890123456789');
assert.equal(matched.length,2);assert.equal(matched[0].tweetId,'1234567890123456789');
assert.equal(U.formatImportTxt([{media:'HDcFkm3aMAMTH1A.jpg',url:old1}]),`media=HDcFkm3aMAMTH1A.jpg\nurl=${old1}\n`);
console.log('PASS: 64位匹配、旧文件名、orig/large、TXT 格式');
const merged=U.mergeReports(
  [{tweetId:'1111111111111111111',oldUrl:old1,mode:'missing'}],
  [{tweetId:'1111111111111111111',oldUrl:old1,mode:'upgrade'},
   {tweetId:'2222222222222222222',oldUrl:old2,mode:'upgrade'}]);
assert.equal(merged.length,2);
assert.equal(merged[0].mode,'missing');
assert.equal(merged[1].mode,'upgrade');
assert.equal(U.formatImportTxt([{media:'abc123.jpg',url:old2,upgrade:true}]),
  `media=abc123.jpg\nurl=${old2}\nupgrade=true\n`);
console.log('PASS: 双报告优先级、质量升级标记');
