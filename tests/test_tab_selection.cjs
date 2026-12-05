'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const path = require('path');

(async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  assert.match(source, /async function resolveCurrentTweetTab\(/);
  assert.ok(source.trimEnd().endsWith('bootstrap();'));
  let browserWindow = {type: 'normal', tabs:[{id: 101, active: true, url:'https://x.com/test/status/1234567890123456789'}]};
  let calls = 0;
  const context = {
    globalThis: {MediaUtils:{}},
    chrome: {
      windows: {getLastFocused: async options => {
        calls++;
        assert.deepStrictEqual(Array.from(options.windowTypes), ['normal']);
        assert.strictEqual(options.populate, true);
        return browserWindow;
      }},
      tabs: {get:()=>{throw new Error('should not use cached tab ID')}}
    },
    document: {getElementById:()=>({})},
    console
  };
  vm.createContext(context);
  vm.runInContext(source.replace(/\nbootstrap\(\);\s*$/, '\n'), context);
  assert.strictEqual((await vm.runInContext('resolveCurrentTweetTab()',context)).id,101);
  // A new tweet becomes active while the extension's popup stays open.
  browserWindow = {type:'normal',tabs:[{id:202,active:true,url:'https://x.com/i/status/2345678901234567890'}]};
  assert.strictEqual((await vm.runInContext('resolveCurrentTweetTab()',context)).id,202);
  browserWindow = {type:'normal',tabs:[{id:303,active:true,url:'https://twitter.com/User/status/2345678901234567890/photo/1'}]};
  assert.strictEqual((await vm.runInContext('resolveCurrentTweetTab()',context)).id,303);
  browserWindow = {type:'normal',tabs:[{id:304,active:true,url:'https://x.com/home'}]};
  await assert.rejects(vm.runInContext('resolveCurrentTweetTab()',context), /不是 X 推文详情页/);
  browserWindow = {type:'normal',tabs:[]};
  await assert.rejects(vm.runInContext('resolveCurrentTweetTab()',context), /没有找到正常浏览器窗口/);
  assert.strictEqual(calls,5);

  let onClicked;
  let createOptions;
  let updateCalled = [];
  const panelUrl = 'chrome-extension://test/panel.html';
  let allWindows = [];
  const backgroundContext = {chrome: {
    action:{onClicked:{addListener:cb=>onClicked=cb}},
    runtime:{getURL:()=>panelUrl},
    windows:{getAll:async()=>allWindows,create:async args=>{createOptions=args},update:async(...args)=>{updateCalled.push(args)}},
    tabs:{update:async(...args)=>{updateCalled.push(args)}}
  },console};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','background.js'),'utf8'),backgroundContext);
  await onClicked({id:101});
  assert.strictEqual(createOptions.url,panelUrl);
  allWindows=[{id:20,tabs:[{id:21,url:panelUrl}]}];
  createOptions=null;
  await onClicked({id:202});
  assert.strictEqual(createOptions,null,'existing panel must be reused');
  assert.strictEqual(updateCalled[0][1].active,true);
  assert.strictEqual(updateCalled[0][1].url,undefined,'existing panel must not reload with old tab ID');
  console.log('PASS: five dynamic tab selection cases + panel reuse; no stale ID.');
})().catch(e=>{console.error(e);process.exitCode=1;});
