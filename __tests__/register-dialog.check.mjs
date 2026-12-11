// Run: node __tests__/register-dialog.check.mjs
// Uses an isolated browser context and a temporary route; never touches the cashier's saved data.
import assert from 'node:assert/strict';
import { mkdir, writeFile, mkdtemp, copyFile } from 'node:fs/promises';

import path from 'node:path';
import { rmSync } from 'node:fs';
import { chromium } from 'playwright';
import next from 'next';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
await mkdir(path.join(projectRoot,'.run'),{recursive:true});
const scratch = await mkdtemp(path.join(projectRoot,'.run','register-check-'));
const route = path.join(scratch, 'app', 'register-ui-check');
let base = process.argv[2] || 'http://127.0.0.1:3021';
let app, server;
let browser, page;
try {
  await mkdir(route, { recursive: true });
  await copyFile(path.join(projectRoot,'postcss.config.mjs'),path.join(scratch,'postcss.config.mjs'));
  await writeFile(path.join(scratch, 'package.json'), JSON.stringify({name:'register-layout-check',private:true}));
  await writeFile(path.join(scratch, 'tsconfig.json'), JSON.stringify({compilerOptions:{jsx:'preserve',moduleResolution:'bundler',module:'esnext',target:'ES2020',esModuleInterop:true,skipLibCheck:true,paths:{'@/*':['../../*']}}}));
  await writeFile(path.join(scratch, 'app', 'layout.tsx'), "import '@/app/globals.css'; export default function Layout({children}){return <html><body>{children}</body></html>}");
  await writeFile(path.join(route, 'page.tsx'), `'use client';
import Drawer from '@/components/cashier/shift-drawer-modal';
export default function Check(){return <Drawer open onClose={()=>{}} orders={[]} operatorName="Test cashier" />}`);
  if (!process.argv[2]) {
    app = next({dev:true,dir:scratch,conf:{distDir:'.next',outputFileTracingRoot:scratch,allowedDevOrigins:['127.0.0.1'],images:{unoptimized:true}},webpack:true});
    await app.prepare(); server=createServer(app.getRequestHandler());
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);}); base='http://localhost:'+server.address().port;
  }
  browser = await chromium.launch({headless:true,channel:'chrome'});
  const context = await browser.newContext({viewport:{width:1366,height:768}});
  await context.addInitScript(() => {
    if (sessionStorage.getItem('register-check-seeded')) return;
    localStorage.setItem('rms:staff-purged-dummy-v1','done');
    localStorage.setItem('rms:staff',JSON.stringify([
      {id:'check-cashier',firstName:'Test',lastName:'cashier',role:'cashier',status:'active',pin:'654321',shiftIds:['check-window'],payType:'monthly',salary:0},
      {id:'check-manager',firstName:'Check',lastName:'manager',role:'manager',status:'active',pin:'123456',shiftIds:['check-window'],payType:'monthly',salary:0}
    ]));
    localStorage.setItem('pos:shift-windows',JSON.stringify([{id:'check-window',name:'Test shift',kind:'pos',startMin:0,endMin:1440,cashBearing:true,enabled:true,colorTag:'black',managerMode:'dedicated',managerId:'check-manager'}]));
    localStorage.setItem('rms:staff-shifts',JSON.stringify([{id:'test-roster',staffId:'check-cashier',templateId:'check-window',day:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date().getDay()],start:'00:00',end:'23:59',active:true}]));
    localStorage.setItem('pos:session',JSON.stringify({staffId:'check-cashier',name:'Test cashier',role:'cashier',accessLevel:'cashier',loginAt:Date.now()}));
    localStorage.setItem('pos:register-shifts',JSON.stringify([{id:'ui-check',windowId:'check-window',openApprovedById:'check-manager',openApprovedByName:'Check manager',number:'SH-CHECK',period:'Test shift',cashier:'Test cashier',openedAt:Date.now(),openingFloat:5000,movements:Array.from({length:12},(_,i)=>({id:'m'+i,type:'cash-in',amount:10,reason:'Test change '+i,at:Date.now()})),status:'OPEN'}]));
    sessionStorage.setItem('register-check-seeded','1');
  });
  page = await context.newPage(); page.on('pageerror',e=>console.error('BROWSER',e.message));page.on('console',m=>{if(m.type()==='error')console.error(m.text());});page.on('requestfailed',r=>console.error('REQUEST',r.url(),r.failure()));
  await page.goto(base+'/register-ui-check',{timeout:60000,waitUntil:'domcontentloaded'});
  const panel = page.getByRole('dialog',{name:'Shift and cash register',exact:true});
  await panel.waitFor({timeout:30000});
  await page.getByText('Expected cash in drawer',{exact:true}).waitFor();
  async function fit(){
    const result = await panel.evaluate(el => {
      const rect=el.getBoundingClientRect();
      const clipped=[...el.querySelectorAll('*')].filter(n => n.clientHeight>0 && n.scrollHeight>n.clientHeight+2 && getComputedStyle(n).overflowY !== 'visible').map(n=>n.className);
      const outside=[...el.querySelectorAll('input,button')].filter(n=>{const r=n.getBoundingClientRect();return r.width && (r.bottom>rect.bottom+1 || r.right>rect.right+1 || r.top<rect.top-1)}).length;
      return {height:rect.height,width:rect.width,clipped,outside};
    });
    assert.deepEqual(result.clipped,[], 'Content must fit without hidden overflow');
    assert.equal(result.outside,0,'Controls stay within the register');
    return result.height;
  }
  const height=await fit();
  const rect=await panel.boundingBox(); assert.ok(rect.width <= 1366*.51, 'Drawer uses half the cashier width'); assert.ok(rect.x > 600, 'Drawer docks on the right');
  await page.screenshot({path:path.join(projectRoot,'.run','register-overview.png')});
  await page.getByRole('tab',{name:/Breaks/}).click();
  await page.getByRole('button',{name:'Take break',exact:true}).click();
  await page.getByRole('button',{name:'End break',exact:true}).waitFor(); await fit();
  await page.getByRole('button',{name:'End break',exact:true}).click();
  assert.equal(await panel.locator('tbody tr').count(),1);
  for(const viewport of [{width:1024,height:600},{width:640,height:480}]){
    await page.setViewportSize(viewport);await page.waitForTimeout(100);
    for(const name of [/Overview/,/Breaks/,/02\s+Cash/,/Close shift/]){await page.getByRole('tab',{name}).click();await fit();}
  }
  await page.setViewportSize({width:1366,height:768});await page.waitForTimeout(100);
  await page.getByRole('tab',{name:/02\s+Cash/}).click();
  assert.equal(await fit(),height);
  assert.equal(await panel.locator('tbody tr').count(),5);
  await page.getByRole('button',{name:'Next movements'}).click();
  await page.getByRole('button',{name:'Next movements'}).click();
  assert.equal(await panel.locator('tbody tr').count(),2);
  await page.getByRole('button',{name:'Safe drop',exact:true}).click();
  await page.getByLabel('Amount (').fill('99999');
  await page.getByLabel('Reason / reference').fill('Check guard');
  await page.getByRole('button',{name:'Record safe drop'}).click();
  await page.getByText('This amount exceeds the expected cash in the drawer.').waitFor();
  await fit();
  for(const [type,button,value] of [['Cash-in','Record cash-in','20'],['Paid-out','Record paid-out','10'],['Safe drop','Record safe drop','10']]){
    await page.getByRole('button',{name:type,exact:true}).click();
    await page.getByLabel('Amount (').fill(value);await page.getByLabel('Reason / reference').fill('Verified movement');
    await page.getByRole('button',{name:button,exact:true}).click();
    assert.equal(await page.getByLabel('Amount (').inputValue(),''); await fit();
  }
  await page.getByRole('tab',{name:/Close shift/}).click();
  assert.equal(await fit(),height);
  assert.equal(await page.getByRole('button',{name:'Review closing'}).isDisabled(),true);
  await page.getByRole('button',{name:'Direct total',exact:true}).click();
  await page.getByLabel(/Total \(/).fill('5120'); await fit();
  await page.getByRole('button',{name:'Notes & coins',exact:true}).click();
  await page.getByLabel(/5,000 quantity/).fill('1');
  await page.getByRole('button',{name:'Review closing'}).click();
  await page.getByText('Add a handover note to explain the variance.').waitFor();
  await page.getByLabel(/Handover note/).fill('Test variance');
  await page.getByRole('button',{name:'Review closing'}).click();
  await page.getByRole('button',{name:'Confirm & save Z-report'}).waitFor();
  assert.equal(await fit(),height);
  for(const viewport of [{width:1024,height:600},{width:800,height:600},{width:640,height:480}]){
    await page.setViewportSize(viewport);await page.waitForTimeout(100);await fit();
  }
  await page.setViewportSize({width:1366,height:768});await page.waitForTimeout(100);
  await page.getByLabel('Closing manager PIN').fill('111111');
  await page.getByRole('button',{name:'Confirm & save Z-report'}).click();
  await page.getByText('Incorrect PIN.',{exact:true}).waitFor(); await fit();
  await page.getByLabel('Closing manager PIN').fill('123456');
  await page.getByRole('button',{name:'Confirm & save Z-report'}).click();
  await page.getByText('Shift closed successfully').waitFor();
  assert.equal(await fit(),height);
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('pos:register-shifts'))[0]);
  assert.equal(saved.breaks.length,1);assert.ok(saved.breaks[0].endAt);assert.equal(saved.movements.length,15);
  assert.equal(saved.status,'CLOSED');assert.equal(saved.countedCash,5000);assert.equal(saved.variance,-120);assert.equal(saved.closeApprovedById,'check-manager');
  await page.getByRole('button',{name:'Open next shift'}).click();
  const opening=page.getByRole('dialog',{name:'Open register shift',exact:true});
  await opening.waitFor();
  assert.equal(Math.round((await opening.boundingBox()).height),Math.round(height));
  assert.equal(await opening.evaluate(el=>el.scrollHeight>el.clientHeight),false);
  for(let i=0;i<6;i++) await page.getByLabel('PIN digit '+(i+1),{exact:true}).fill('123456'[i]);
  await page.getByLabel(/Opening float/).fill('2000');
  await page.getByRole('button',{name:'Open register shift',exact:true}).click();
  await panel.waitFor(); await page.getByText('Expected cash in drawer',{exact:true}).waitFor();await fit();
  const ledger=await page.evaluate(()=>JSON.parse(localStorage.getItem('pos:register-shifts')));
  assert.equal(ledger[0].status,'OPEN');assert.equal(ledger[0].openingFloat,2000);assert.equal(ledger[0].openApprovedById,'check-manager');
  console.log('PASS: half-screen drawer, equal heights, no scrolling, breaks, all cash movements, count modes, wrong/right closing PIN, Z-report and reopen with approval.');
} catch(error) {
 console.error(error); if(page){console.error((await page.locator('body').innerText()).slice(0,2000));await page.screenshot({path:path.join(projectRoot,'.run','register-check.png')});} process.exitCode=1;
} finally {
  await browser?.close();
  if(server) await new Promise(resolve=>server.close(resolve));
  await app?.close();
  assert.ok(path.resolve(scratch).startsWith(path.resolve(projectRoot,'.run') + path.sep));
  rmSync(scratch,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  process.exit(process.exitCode || 0);
}
