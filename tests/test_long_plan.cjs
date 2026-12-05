const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
process.env.TZ='America/New_York';
const context=vm.createContext({Date,Intl,console});
vm.runInContext(fs.readFileSync('frontend/js/plan-builder.js','utf8'),context);
const engine=vm.runInContext('nowraLongPlan',context);
const spec={goal:'Network Engineer',durationUnit:'months',durationCount:3,minutes:45,weekdays:[1,2,3,4,5],startDate:'2027-01-04',startTime:'15:00'};
test('three calendar months generates 65 weekday sessions rather than 12 weeks',()=>{
 const result=engine.schedule(spec,'draft',new Date('2026-12-05'));
 assert.equal(result.rows.length,65);assert.equal(result.endExclusive,'2027-04-04');assert.equal(result.rows.at(-1).date,'2027-04-02');assert.equal(result.rows.reduce((n,r)=>n+r.minutes,0),2925);assert.ok(result.rows.every(r=>r.time==='15:00'));
 assert.equal(engine.schedule({...spec,durationUnit:'weeks',durationCount:12},'draft',new Date('2026-12-05')).rows.length,60);
});
test('month end clamps and past or nonexistent wall-clock times are rejected',()=>{
 assert.equal(engine.schedule({...spec,startDate:'2027-01-31',durationCount:1},'d',new Date('2026-12-05')).endExclusive,'2027-02-28');
 assert.throws(()=>engine.schedule(spec,'d',new Date('2030-01-01')),/past/);
 assert.throws(()=>engine.schedule({...spec,startDate:'2027-03-14',startTime:'02:30',weekdays:[0],durationUnit:'days',durationCount:1},'d',new Date('2026-12-05')),/daylight/);
});
test('resuming retries only missing batches and does not publish partial plans',async()=>{
 const stored=new Map();context.localStorage={getItem:k=>stored.get(k)||null,setItem:(k,v)=>stored.set(k,v)};
 let id=0,calls=0;
 const builder=context.createNowraPlanBuilder({storageKey:'test',id:()=>String(++id),refresh(){}});
 builder.configure('chat',{...spec,startDate:'2099-01-05',durationUnit:'weeks',durationCount:2});
 const request=async(action,data)=>{if(action==='plan_outline')return {outline:[{id:'p',title:'Foundations',objective:'Learn',sessions:data.slotCount}]};calls++;if(calls===2)throw Error('Timeout');return {lessons:data.slots.map(s=>({slotId:s.id,title:'Lesson',completionCheck:'Explain',steps:[{minutes:45,instructions:'Practice'}]}))};};
 await builder.generate('chat',request);assert.equal(builder.get('chat').status,'failed');assert.equal(Object.keys(builder.get('chat').lessons).length,5);
 await builder.generate('chat',request);assert.equal(builder.get('chat').status,'review');assert.equal(calls,3);assert.equal(Object.keys(builder.get('chat').lessons).length,10);
});

test('a time-only revision preserves session IDs and cached lessons',()=>{
 context.localStorage={getItem:()=>null,setItem(){}};let i=0;
 const b=context.createNowraPlanBuilder({storageKey:'revision',id:()=>String(++i),refresh(){}});
 const lesson={steps:[{minutes:45,instructions:'Learn'}],completionCheck:'Explain'};
 b.revise('chat',{plan:{id:'plan',spec:{...spec,startDate:'2099-01-05',durationUnit:'weeks',durationCount:1},revision:1},rows:[{id:'old',date:'2099-01-05',time:'15:00',minutes:45,lesson}]},{startTime:'16:00',minutes:0,appendWeeks:0});
 assert.equal(b.get('chat').rows[0].id,'old');assert.equal(b.get('chat').rows[0].time,'16:00');assert.equal(b.get('chat').lessons.old.completionCheck,'Explain');
});
