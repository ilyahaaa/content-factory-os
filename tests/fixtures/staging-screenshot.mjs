import { createServer } from 'node:http';

const tenant = '10000000-0000-0000-0000-000000000001';
const project = '20000000-0000-0000-0000-000000000001';
const publication = '40000000-0000-0000-0000-000000000001';
const user = { id: '30000000-0000-0000-0000-000000000001', aud: 'authenticated', email: 'fixture@example.test',
  role: 'authenticated', app_metadata: {}, user_metadata: {}, identities: [], created_at: '2026-11-24T00:00:00Z' };
const expiresAt = Math.floor(Date.now() / 1000) + 3600;
const base64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = [base64({ alg: 'HS256', typ: 'JWT' }), base64({ sub: user.id, exp: expiresAt, role: 'authenticated' }), 'fixture'].join('.');
const cookie = 'cfos-stage-session=base64-' + base64({
  access_token: jwt, refresh_token: 'fixture-refresh', expires_at: expiresAt, user, token_type: 'bearer',
}) + '; Path=/stage; SameSite=Lax';
const queue = '/stage?' + new URLSearchParams({ org: tenant, project, view: 'queue' });
const scheduled = '40000000-0000-0000-0000-000000000002';
const rows = {
  storytelling_publications: [],
  tenants: [{ id: tenant, name: 'Synthetic workspace' }],
  memberships: [{ tenant_id: tenant, role: 'owner' }],
  projects: [{ id: project, name: 'Editorial pilot', editorial_timezone: 'Europe/Moscow' }],
  brand_configurations: [{ audience: 'Readers of editorial explainers', voice: 'Plain and evidence-led', strategy_revision: 1,
    hook: '', cta: '', evidence_notes: '', reviewed_source_url: '', reviewed_source_at: null,
    editorial_profile: { language: 'en', theme: 'paper', topic: 'Everyday costs', pillars: 'Transport',
      monetization: '', platforms: ['threads', 'instagram'] } }],
  publications: [{ tenant_id: tenant, project_id: project, id: publication, revision: 1,
    title: 'Synthetic cover', body: 'Scene 1 - Opening shot\nScene 2 - Detail and closing caption', format: 'Carousel',
    status: 'draft', scheduled_on: null, planned_on: null, deleted_at: null }, {
    tenant_id: tenant, project_id: project, id: scheduled, revision: 5, format: 'Threads text', status: 'scheduled',
    title: 'Два маршрута домой', body: 'Сегодня свернул с проспекта во двор.\n\nА вы часто меняете дорогу домой?',
    scheduled_on: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date()), planned_on: null, deleted_at: null,
  }, {
    tenant_id: tenant, project_id: project, id: '40000000-0000-0000-0000-000000000003', revision: 1,
    title: 'Two studio shots', body: 'A different view.\n\nOne more turn.', format: 'Reels storyboard',
    status: 'draft', scheduled_on: null, planned_on: null, deleted_at: null,
  }], audit_events: [],
  content_jobs: [
    { id: '1', format: 'carousel', status: 'queued', attempt: 0, failure: null, publication_id: null },
    { id: '2', format: 'threads', status: 'completed', attempt: 1, failure: null, publication_id: publication },
    { id: '3', format: 'reels', status: 'failed', attempt: 3, failure: 'lease_expired', publication_id: null },
  ],
};
const dayBefore = n => {
  const date = new Date(rows.publications[1].scheduled_on + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()-n);
  return date.toISOString().slice(0,10);
};
rows.publication_metrics = [];
for (let i=0; i<6; i++) {
  const id = '40000000-0000-0000-0000-00000000000'+(i+4);
  rows.publications.push({...rows.publications[0],id,title:'Studio study '+(i+1)+' · '+(i<4?'Transport':'Everyday costs'),format:i<2?'Carousel':'Reels storyboard',
    body:i<4?'Caption: Why walk?':'Caption: A short walk.',
    status:'published',scheduled_on:dayBefore(3+i)});
  rows.publication_metrics.push({publication_id:id,measured_on:dayBefore(i+2),shares:i<2?9:i<4?5:1,saves:i<2?null:1,views:300});
}
const starter = '20000000-0000-0000-0000-000000000002';
const starterPosts = [];
let starterBrand;
createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (url.pathname === '/fixture-login') {
    response.writeHead(302, { 'set-cookie': cookie, location: 'http://127.0.0.1:38221' + queue });
    return response.end();
  }
  const table = url.pathname.split('/').at(-1);
  function reply(value,status=200) {
    response.writeHead(status,{'content-type':'application/json'});
    response.end(JSON.stringify(value));
  }
  if (request.method==='POST' && ['cfos_import_project_template','cfos_update_project_profile',
    'cfos_apply_publication','cfos_mock_publish','cfos_set_editorial_intent'].includes(table)) {
    let payload='';
    for await (const chunk of request) payload+=chunk;
    const a=JSON.parse(payload);
    if (a.p_tenant!==tenant) return reply({code:'42501'},403);
    if (table==='cfos_import_project_template') {
      if (!starterBrand) {
        rows.projects.push({...rows.projects[0],id:starter,name:a.p_template.name});
        starterBrand={...rows.brand_configurations[0],...a.p_template.strategy};
      }
      return reply(starter);
    }
    if (a.p_project!==starter || !starterBrand) return reply({code:'42501'},403);
    if (table==='cfos_update_project_profile') {
      if (a.p_revision!==starterBrand.strategy_revision) return reply({code:'40001'},409);
      starterBrand.editorial_profile=a.p_profile;
      return reply(++starterBrand.strategy_revision);
    }
    if (a.p_action==='create' && a.p_initial_status==='draft') {
      const row={...rows.publications[0],id:crypto.randomUUID(),project_id:starter,title:a.p_title,body:'',format:a.p_format};
      starterPosts.unshift(row);
      return reply(row.id);
    }
    const row=starterPosts.find(p=>p.id===a.p_publication);
    if (!row || row.revision!==a.p_revision) return reply({code:'40001'},409);
    if (table==='cfos_mock_publish' && row.status==='scheduled') {
      return reply({status:'simulated',channel:'instagram',scheduledOn:row.scheduled_on});
    }
    if (table==='cfos_set_editorial_intent' && row.status==='draft') {
      row.planned_on=a.p_day;
      return reply(++row.revision);
    }
    if (a.p_action==='edit' && row.status==='draft') {
      row.title=a.p_title;row.body=a.p_body;row.format=a.p_format;
    } else if (a.p_action==='submit' && row.status==='draft' && row.body.trim()) row.status='in_review';
    else if (a.p_action==='approve' && row.status==='in_review') row.status='approved';
    else if (a.p_action==='schedule' && row.status==='approved') {row.status='scheduled';row.scheduled_on=a.p_date;}
    else return reply({code:'42501'},403);
    row.revision++;
    return reply(row.id);
  }
  if (table === 'cfos_plan_drafts' && request.method === 'POST') {
    let body='';
    for await (const chunk of request) body+=chunk;
    const args=JSON.parse(body);
    if (args.p_project===starter) return reply({code:'PGRST202'},404);
    response.writeHead(200,{'content-type':'application/json'});
    if (args.p_tenant!==tenant || args.p_project!==project || args.p_revision!==1) return response.end('null');
    const ids=args.p_items.map(item=>{
      const id=crypto.randomUUID();
      rows.publications.push({...rows.publications[0],id,title:item.title,format:item.format,body:item.hook,
        status:'draft',revision:3,planned_on:item.day});
      return id;
    });
    return response.end(JSON.stringify(ids));
  }
  if (table === 'cfos_strategy_launch_export' && request.method === 'POST') {
    let payload = '';
    for await (const chunk of request) payload += chunk;
    const args = JSON.parse(payload);
    if (args.p_tenant===tenant && args.p_project===starter) {
      const item=starterPosts.find(r=>r.id===args.p_publication && r.status==='scheduled' && r.revision===args.p_revision);
      return reply(item ? {tenant,project:starter,publication:item.id,body:item.body} : null);
    }
    const approved = args.p_tenant === tenant && args.p_project === project &&
      args.p_publication === scheduled && args.p_revision === 5;
    response.writeHead(200, { 'content-type': 'application/json' });
    return response.end(JSON.stringify(approved ? { tenant, project, publication: scheduled,
      body: rows.publications.find(item => item.id === scheduled).body } : null));
  }
  let row = url.pathname === '/auth/v1/user' ? user : Object.hasOwn(rows, table) ? rows[table] : null;
  if (table==='projects' && url.searchParams.has('id')) row=row.filter(r=>'eq.'+r.id===url.searchParams.get('id'));
  if (url.searchParams.get('project_id')==='eq.'+starter) {
    if (table==='brand_configurations') row=[starterBrand];
    if (table==='publications') row=starterPosts;
    if (table==='publication_metrics') row=[];
  }
  if (table==='publications') {
    for (const key of ['title','format']) {
      if (url.searchParams.has(key)) row=row.filter(r=>'eq.'+r[key]===url.searchParams.get(key));
    }
  }
  if (table === 'publications' && url.searchParams.has('id')) {
    row = row.filter(item => 'eq.' + item.id === url.searchParams.get('id'));
  }
  if (table === 'publications') {
    for(const column of ['scheduled_on','planned_on']) {
      for (const term of url.searchParams.getAll(column)) {
        row=row.filter(p=>p[column] && (term.startsWith('gte.')?p[column]>=term.slice(4):p[column]<term.slice(3)));
      }
    }
    if(url.searchParams.get('status')==='eq.published') row=row.filter(p=>p.status==='published');
    if(url.searchParams.get('status')?.startsWith('in.')) row=row.filter(p=>url.searchParams.get('status').includes(p.status));
  }
  response.writeHead(row ? 200 : 404, { 'content-type': 'application/json' });
  response.end(JSON.stringify(row ?? { message: 'Fixture route unavailable' }));
}).listen(38222, '127.0.0.1');
