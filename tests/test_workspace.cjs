const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function setup(){
 let state={goal:'Python',exp:'Beginner',mins:30,tp:{'Python|0|0':true},completed:{},tasks:[{id:'t',t:'Review',d:false}],events:[{id:'s',sequenceId:'p',type:'Study session',title:'Loops',date:'2099-01-01',time:'18:00',minutes:30}],certs:{}};
 let stored=JSON.stringify(state),sequence=0;
 const factory=vm.runInNewContext(fs.readFileSync('frontend/js/plan-builder.js','utf8')+'\n'+fs.readFileSync('frontend/js/workspace.js','utf8')+'\ncreateNowraWorkspace');
 const workspace=factory({get:()=>state,id:()=>String(++sequence),roadmap:()=>[['Basics','Loops,Functions','https://example.org','Build']],study:x=>x.type==='Study session',knownGoal:x=>x==='Python',validate:rows=>rows.some(r=>r.minutes<5)?'Invalid minutes':'',current:()=>JSON.stringify(state)===stored,save:next=>{state=next;stored=JSON.stringify(next);return true},changed(){}});
 return {workspace,get:()=>state,change:()=>{state.tasks[0].t='Changed';stored=JSON.stringify(state)}};
}
test('workspace migration preserves completed topics with stable identities',()=>{
 const {workspace:w}=setup();const a=w.snapshot(),b=w.snapshot();
 assert.equal(a.roadmaps.Python[0].topics[0].done,true);
 assert.equal(a.roadmaps.Python[0].topics[0].id,b.roadmaps.Python[0].topics[0].id);
});
test('review does not save; apply edits the same session; repeated apply is rejected; Undo restores it',()=>{
 const a=setup(),w=a.workspace;w.snapshot();
 const p=w.prepare([{entity:'session',action:'update',id:'s',data:{title:'New title'}}]);
 assert.equal(a.get().events[0].title,'Loops');w.apply(p);
 assert.equal(a.get().events[0].id,'s');assert.equal(a.get().events[0].title,'New title');
 assert.throws(()=>w.apply(p),/already applied/);w.undo();assert.equal(a.get().events[0].title,'Loops');
 assert.throws(()=>w.apply(p),/already applied/);
});
test('stale previews and unknown records cannot be applied',()=>{
 const a=setup(),w=a.workspace;w.snapshot();const p=w.prepare([{entity:'task',action:'complete',id:'t'}]);a.change();
 assert.throws(()=>w.apply(p),/changed/);assert.throws(()=>w.prepare([{entity:'task',action:'remove',id:'missing'}]),/no longer exists/);
});
test('roadmap reorder keeps completion on its stable topic',()=>{
 const a=setup(),w=a.workspace;const phase=w.snapshot().roadmaps.Python[0];
 w.apply(w.prepare([{entity:'topic',action:'move',parentId:phase.id,id:phase.topics[0].id,data:{index:1}}]));
 assert.equal(a.get().tp['Python|0|1'],true);assert.equal(a.get().tp['Python|0|0'],false);
});
test('invalid quiz answers and score writes cannot be proposed',()=>{
 const {workspace:w}=setup();w.snapshot();
 assert.throws(()=>w.prepare([{entity:'quiz',action:'add',data:{title:'Quiz',questions:[{prompt:'Q',choices:['a','a','b','c'],answer:0,explanation:'E'}]}}]),/Invalid quiz/);
 assert.throws(()=>w.prepare([{entity:'score',action:'set',data:{score:100}}]),/Unsupported/);
});

test('new sessions in one proposed plan share an identity',()=>{
 const {workspace:w}=setup();w.snapshot();
 const p=w.prepare([18,19].map(hour=>({entity:'session',action:'add',data:{title:'Practice',date:'2099-01-02',time:hour+':00',minutes:30,planName:'New plan'}})));
 assert.equal(p.next.events[1].sequenceId,p.next.events[2].sequenceId);
});
test('a proposal can add a milestone and its topics together',()=>{
 const {workspace:w}=setup();w.snapshot();
 const p=w.prepare([{entity:'milestone',action:'add',id:'new-phase',data:{title:'Advanced'}},{entity:'topic',action:'add',parentId:'new-phase',data:{title:'Generators'}}]);
 assert.equal(p.next.workspace.roadmaps.Python[1].topics[0].title,'Generators');
});

test('overlaps return requested and existing records without shifting or saving',()=>{
 const a=setup(),w=a.workspace;w.snapshot();
 const op={entity:'session',action:'add',data:{title:'New study',date:'2099-01-01',time:'18:15',minutes:30}};
 assert.throws(()=>w.prepare([op]),error=>{assert.equal(error.code,'schedule_conflict');assert.equal(error.conflicts[0].requested.time,'18:15');assert.equal(error.conflicts[0].existing.id,'s');assert.equal(error.operations[0].data.time,'18:15');return true;});
 assert.equal(a.get().events.length,1);assert.equal(a.get().events[0].time,'18:00');
});
test('back-to-back sessions and editing a session itself do not conflict',()=>{
 const {workspace:w}=setup();w.snapshot();
 assert.doesNotThrow(()=>w.prepare([{entity:'session',action:'add',data:{title:'Next',date:'2099-01-01',time:'18:30',minutes:30}}]));
 assert.doesNotThrow(()=>w.prepare([{entity:'session',action:'update',id:'s',data:{time:'18:10'}}]));
});
test('deleting the conflict is only a pending preview until approval',()=>{
 const a=setup(),w=a.workspace;w.snapshot();
 const p=w.prepare([{entity:'session',action:'add',data:{title:'New study',date:'2099-01-01',time:'18:15',minutes:30}},{entity:'session',action:'remove',id:'s',data:{}}]);
 assert.equal(a.get().events[0].id,'s');w.apply(p);assert.equal(a.get().events.length,1);assert.equal(a.get().events[0].time,'18:15');
});

test('a plan with more than 100 sessions saves atomically and repeated saves are idempotent',()=>{
 const a=setup(),w=a.workspace;w.snapshot();
 const rows=Array.from({length:120},(_,i)=>{const d=new Date(2099,0,i+2,12);return {id:'long'+i,sequenceId:'long-plan',title:'Practice',date:[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'),time:'18:00',minutes:30,type:'Study session',lesson:{completionCheck:'Explain',steps:[{minutes:30,instructions:'Practice'}]}};});
 const preview=w.preparePlan({id:'job',planId:'long-plan',spec:{goal:'Python'},outline:[],timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone},rows);
 assert.equal(a.get().events.length,1);w.applyPlan(preview);assert.equal(a.get().events.length,121);w.applyPlan(preview);assert.equal(a.get().events.length,121);w.undo();assert.equal(a.get().events.length,1);
});
