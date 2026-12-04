import { test, expect } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { calculateDistributionTotals } from "../../src/lib/distributionTotals";
let server: Server, origin: string, directory: string;
const registrations = [
  { id: "r1", createdAt:"2026-09-01T12:00:00Z", participantCount:1, paymentStatus: "PAID", totalAmount: 101165 },
  { id: "r2", createdAt:"2026-09-02T12:00:00Z", participantCount:1, paymentStatus: "PAID", totalAmount: 19965 },
  { id: "r3", createdAt:"2026-09-03T12:00:00Z", participantCount:1, paymentStatus: "INVOICED", totalAmount: 28750 }
];
const payments = [{ registrationId: "r1", status: "PAID", amount: 101165 }];
const cohort = { id: "qa", title: "Synthetic Finance QA", shortName: "QA Fall", status: "COMPLETED", startDate:"2026-10-29T19:30:00Z", endDate:"2026-12-03T21:30:00Z", defaultTimezone:"America/New_York", presenter: {firstName:"Avery",lastName:"Example"}, sessions:[], registrations, paymentRecords:payments, invoiceDrafts:[], _count:{registrations:3,participants:0,sessions:0} };
test.beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "mission-finance-ui-"));
  const root = process.cwd(), entry = path.join(directory, "entry.tsx");
  await writeFile(entry, `import React from "react";import{createRoot}from"react-dom/client";import{CohortDetailClient}from ${JSON.stringify(path.join(root,"src/components/admin/CohortDetailClient"))};import{CohortsClient}from ${JSON.stringify(path.join(root,"src/components/admin/CohortsClient"))};createRoot(document.getElementById('root')!).render(location.pathname==='/cohorts'?<CohortsClient/>:<CohortDetailClient id="qa"/>);`);
  const req = createRequire(path.join(root,"package.json")), esbuild = createRequire(req.resolve("tsx"))("esbuild");
  await esbuild.build({entryPoints:[entry],outfile:path.join(directory,"app.js"),bundle:true,jsx:"automatic",platform:"browser",format:"iife",nodePaths:[path.join(root,"node_modules")],tsconfig:path.join(root,"tsconfig.json"),plugins:[{name:"fixture-navigation",setup(build:any){build.onResolve({filter:/^next\/navigation$/},()=>({path:"navigation",namespace:"fixture"}));build.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:"export const useRouter=()=>({push:url=>location.assign(url),refresh:()=>{},replace:url=>location.replace(url)});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);",loader:"js"}));}}],define:{"process.env.NODE_ENV":'"test"'}});
  server = createServer(async (request,response) => {
    const file = request.url?.split("?")[0];
    if(file === "/app.js") { response.setHeader("Content-Type","text/javascript"); response.end(await readFile(path.join(directory,"app.js"))); }
    else if(file?.endsWith(".css")) { response.setHeader("Content-Type","text/css"); response.end(await readFile(path.join(root,"src/app",file.slice(1)))); }
    else { response.setHeader("Content-Type","text/html"); response.end('<!doctype html><html><head><link rel="stylesheet" href="/globals.css"><link rel="stylesheet" href="/ui-foundation.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>'); }
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const address=server.address(); if(!address||typeof address==="string")throw new Error("Missing port"); origin=`http://127.0.0.1:${address.port}`;
});
test.afterAll(async()=>{if(server){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}if(directory)await rm(directory,{recursive:true,force:true});});

for (const writeoff of [false,true]) {
  test(`list, overview and Finance Snapshot share collected totals${writeoff?" with writeoffs":""}`,async({page},info)=>{
    const rows = writeoff ? [...registrations,{id:"writeoff",createdAt:"2026-09-04T12:00:00Z",participantCount:1,paymentStatus:"UNCOLLECTIBLE",totalAmount:1000}] : registrations;
    const totals=calculateDistributionTotals({registrations:rows,payments,payouts:[],commissionPercent:35,tlSharePercent:65});
    const errors:string[]=[];page.on("pageerror",e=>{errors.push(e.message);console.error(e.stack);});
    await page.route("**/api/**",async route=>{
      expect(route.request().method()).toBe("GET");
      const url=new URL(route.request().url());let data:unknown=[];
      if(url.pathname==="/api/cohorts")data=[{...cohort,registrations:rows}];
      else if(url.pathname==="/api/cohorts/qa")data={...cohort,registrations:rows};
      else if(url.pathname.endsWith("/support-team"))data={revision:"1",members:[],reminders:[],calendar:[]};
      else if(url.pathname.endsWith("/registrations"))data=rows;
      else if(url.pathname==="/api/payments")data=payments;
      else if(url.pathname==="/api/distributions")data={distribution:{commissionPercent:35,tlSharePercent:65,payouts:[]},totals};
      await route.fulfill({json:{success:true,data}});
    });
    await page.goto(origin+"/cohorts");
    await expect(page.getByText("80.8%",{exact:true})).toBeVisible();
    await page.goto(origin+"/cohorts/qa");
    await expect(page.locator(".cohort-finance-wow-card").first()).toContainText("80.8%");
    await page.getByRole("button",{name:"Distribution",exact:true}).click();
    await expect(page.getByText("Finance Snapshot",{exact:true})).toBeVisible();
    const card=page.locator(".distribution-card-main");
    await expect(card).toContainText("80.8% paid in");
    await expect(card).toContainText("$121,130");
    await expect(card).toContainText(writeoff?"$150,880":"$149,880");
    await expect(page.locator(".cohort-metric-card").filter({hasText:"Payment Ratio"})).toContainText("80.8%");
    if(writeoff)await expect(card).toContainText("$1,000 uncollectible");
    expect(errors).toEqual([]);
    await page.screenshot({path:info.outputPath(writeoff?"finance-writeoff.png":"finance-consistent.png"),fullPage:true});
  });
}
