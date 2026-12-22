// Test-only PostgREST subset backed by real PostgreSQL (PGlite).
// This is not a replacement for a staging Supabase deployment.
const http = require('node:http');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const ts = require('typescript');
const db = new PGlite();
// Isolated Storage API fixture; image writes never reach production Supabase.
const storedImages = new Map();
const ident = s => { if (!/^[a-z_][a-z_0-9]*$/i.test(s)) throw Error('Invalid identifier'); return '"' + s + '"'; };
const tables = new Set(['orders','menu_items','categories','cafe_settings','tables','audit_logs','order_counter','payment_checkouts']);
async function start() {
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
  const schema = fs.readFileSync('supabase/schema.sql','utf8').replace(/CREATE EXTENSION[^;]+;/g,'').replace(/DO \$\$[\s\S]*?END \$\$;/g,'').replace(/ALTER PUBLICATION[^;]+;/g,'');
  await db.exec(schema);
  const { randomBytes, scryptSync } = require('node:crypto');
  for (const [email,password] of [
    ['tanishaseal20@gmail.com','fixture-staff-password'], ['sonmarinventure@gmail.com','fixture-staff-password'],
    ['sknishanali25@gmail.com','fixture-staff-password'],
    // Keep a stale credential in the fixture to prove revocation also works before database cleanup.
    ['mamonix109@gmail.com','fixture-kitchen-password'], ['primerolexyt704@gmail.com','fixture-kitchen-password'],
  ]) {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 64).toString('hex');
    await db.query('INSERT INTO cafe_settings(key,value) VALUES($1,$2)', ['staff_login_v4:' + email, JSON.stringify({salt,hash})]);
  }
  await db.exec(fs.readFileSync('supabase/migrations/20261113_workflow.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261115_order_discounts.sql','utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261202_payments.sql','utf8'));
  const initial = { exports: {} };
  new Function('exports','require','module',ts.transpileModule(fs.readFileSync('src/lib/initialData.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(initial.exports, require, initial);
  const staff = initial.exports.staffCategory;
  await db.query('INSERT INTO categories(id,title,subtitle,emoji,hero_label,icon_svg,sort_order) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING', [staff.id,staff.title,staff.subtitle,staff.emoji,staff.heroLabel,staff.iconSvg,staff.sortOrder]);
  for (const i of initial.exports.initialMenuItems) {
    await db.query('INSERT INTO menu_items(id,category_id,category_name,name,price,image_url,stock,is_available,sizes,sort_order) VALUES($1,$2,$3,$4,$5,$6,10,true,$7,$8) ON CONFLICT(id) DO NOTHING', [i.id,i.categoryId,i.category,i.name,i.price,i.img,JSON.stringify(i.sizes),i.sortOrder ?? 0]);
  }
  const server = http.createServer(async (req,res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/health') { res.end('ok'); return; }
      if (url.pathname.startsWith('/storage/v1/object/menu-images/')) {
        const key = url.pathname.split('/').pop();
        if (req.method === 'POST') {
          const chunks = []; for await (const chunk of req) chunks.push(chunk);
          storedImages.set(key, Buffer.concat(chunks));
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ Key: 'menu-images/' + key, Id: key })); return;
        }
        if (req.method === 'GET' && storedImages.has(key)) {
          res.setHeader('Content-Type', 'image/webp'); res.end(storedImages.get(key)); return;
        }
        res.statusCode = 404; res.end(JSON.stringify({ message: 'Not found' })); return;
      }
      // Local-only fixture: reproduce the production schema gap after creating
      // test orders. This server binds exclusively to the loopback interface.
      if (url.pathname === '/test/legacy-orders' && req.method === 'POST') {
        await db.exec('ALTER TABLE orders DROP COLUMN is_deleted, DROP COLUMN deleted_by, DROP COLUMN deleted_at, DROP COLUMN is_paid, DROP COLUMN paid_at, DROP COLUMN settled_by');
        res.end('ok'); return;
      }
      let text=''; for await (const chunk of req) text += chunk;
      const body = text ? JSON.parse(text) : null;
      const path = url.pathname.replace('/rest/v1/', '');
      let rows;
      if (path.startsWith('rpc/')) {
        const name = path.slice(4);
        if (!['place_order','patch_cafe_config','verify_staff_otp','complete_payment_checkout'].includes(name)) throw Error('Unknown RPC');
        const keys = Object.keys(body); const values=keys.map(k=>typeof body[k] === 'object' ? JSON.stringify(body[k]) : body[k]);
        rows = (await db.query(`SELECT ${ident(name)}(${keys.map((k,i)=>ident(k)+' => $'+(i+1)).join(',')}) AS result`,values)).rows[0].result;
      } else {
        if (!tables.has(path)) throw Error('Unknown table');
        const values=[]; const bind=v=>{ values.push(v); return '$'+values.length; };
        const where=[];
        for (const [key,v] of url.searchParams) {
          if (['select','order','limit','offset','on_conflict','columns'].includes(key)) continue;
          if (v.startsWith('eq.')) where.push(ident(key)+' = '+bind(v.slice(3)));
          else if (v === 'is.null') where.push(ident(key)+' IS NULL');
          else if (v.startsWith('neq.')) where.push(ident(key)+' <> '+bind(v.slice(4)));
          else if (v.startsWith('gt.')) where.push(ident(key)+' > '+bind(v.slice(3)));
          else if (v.startsWith('like.')) where.push(ident(key)+' LIKE '+bind(v.slice(5)));
          else if (v.startsWith('in.(')) where.push(ident(key)+' IN ('+v.slice(4,-1).split(',').map(bind).join(',')+')');
          else throw Error('Unsupported filter '+v);
        }
        const suffix=where.length?' WHERE '+where.join(' AND '):'';
        if (['GET','HEAD'].includes(req.method)) {
          const select=url.searchParams.get('select')||'*';
          let sql='SELECT '+(select==='*'?'*':select.split(',').map(ident).join(','))+' FROM '+ident(path)+suffix;
          if(url.searchParams.has('order')) {
            const columns = url.searchParams.get('order').split(',').map(part => {
              const [col,dir] = part.split('.');
              return ident(col) + (dir === 'desc' ? ' DESC' : ' ASC');
            });
            sql += ' ORDER BY ' + columns.join(', ');
          }
          if(url.searchParams.has('limit')) sql+=' LIMIT '+Number(url.searchParams.get('limit'));
          if(url.searchParams.has('offset')) sql+=' OFFSET '+Number(url.searchParams.get('offset'));
          rows=(await db.query(sql,values)).rows;
        } else if (req.method==='PATCH') {
          const assignments=Object.entries(body).map(([key,v])=>ident(key)+' = '+bind(typeof v==='object'&&v!==null?JSON.stringify(v):v));
          rows=(await db.query('UPDATE '+ident(path)+' SET '+assignments.join(',')+suffix+' RETURNING *',values)).rows;
        } else if (req.method==='DELETE') {
          rows=(await db.query('DELETE FROM '+ident(path)+suffix+' RETURNING *',values)).rows;
        } else {
          rows=[];
          for(const entry of Array.isArray(body)?body:[body]) {
            const keys=Object.keys(entry); const vals=Object.values(entry).map(v=>typeof v==='object'&&v!==null?JSON.stringify(v):v);
            let sql='INSERT INTO '+ident(path)+' ('+keys.map(ident).join(',')+') VALUES ('+keys.map((_,i)=>'$'+(i+1)).join(',')+')';
            if((req.headers.prefer||'').includes('resolution=merge-duplicates')) {
              const pk=path==='cafe_settings'?'key':path==='tables'?'table_number':'id';
              sql+=' ON CONFLICT('+ident(pk)+') DO UPDATE SET '+keys.filter(k=>k!==pk).map(k=>ident(k)+'=excluded.'+ident(k)).join(',');
            }
            rows.push(...(await db.query(sql+' RETURNING *',vals)).rows);
          }
        }
        if ((req.headers.accept||'').includes('vnd.pgrst.object')) rows=rows[0]||null;
      }
      res.setHeader('Content-Type','application/json'); res.end(JSON.stringify(rows));
    } catch(e) { res.statusCode=400; res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({message:e.message,code:e.code||'TEST_ERROR'})); }
  });
  server.listen(3200,'127.0.0.1',()=>console.log('Isolated PostgreSQL HTTP test adapter ready on 3200'));
}
start().catch(e=>{ console.error(e); process.exit(1); });
