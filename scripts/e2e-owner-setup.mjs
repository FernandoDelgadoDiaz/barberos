// All network is intercepted; never contacts production or creates real records.
import assert from 'node:assert/strict'
import { LEGAL_READY } from '../src/legal/legal.ts'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const DIST=resolve(process.argv[2]||'dist-e2e')
assert.ok(existsSync(join(DIST,'index.html')))
const MIME={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webmanifest':'application/manifest+json'}
const TENANT={id:'t1',slug:'synthetic-shop',name:'Barbería E2E',is_active:true,is_exempt_trial:true,subscription_status:'active',opening_time:'09:00',closing_time:'21:00',
  commission_rules:{resets_daily:true,rules:[{from_service:1,to_service:null,barber_pct:50,owner_pct:50}]}}
const browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'chrome'})
let scenarios=0
async function scenario(name, opts, fn) {
  const context=await browser.newContext({viewport:{width:opts.width||390,height:844},isMobile:(opts.width||390)<768,
    hasTouch:(opts.width||390)<768,baseURL:'http://app.test',serviceWorkers:'block'})
  const user={id:'u1',aud:'authenticated',role:'authenticated',email:'test@example.invalid',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'}
  const exp=Math.floor(Date.now()/1000)+3600
  const session={access_token:'e2e.'+Buffer.from(JSON.stringify({sub:user.id,exp})).toString('base64url')+'.sig',
    token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:'r',user}
  const profile={id:'p1',user_id:user.id,tenant_id:TENANT.id,role:opts.role||'owner',display_name:'E2E',is_active:true,works_as_barber:opts.works===true,earning_mode:'tenant_rules'}
  const state={barbers:opts.barbers??1,services:1,products:0,attention:false,fail:false,writes:[],reads:[],registration:null,requests:[],resends:[]}
  if(opts.session!==false) await context.addInitScript(s=>{if(!sessionStorage.getItem('seeded')){localStorage.setItem('barberos-auth-token',s);sessionStorage.setItem('seeded','1')}},JSON.stringify(session))
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),method=req.method()
    if(url.host==='app.test') {
      if(url.pathname==='/.netlify/functions/create-tenant') {
        state.registration=req.postDataJSON()
        state.requests.push('create-tenant')
        if(opts.createTenant) return route.fulfill({status:opts.createTenant.status,json:opts.createTenant.json})
        return route.fulfill({json:{success:true,tenant_id:TENANT.id,slug:TENANT.slug,email_verification:opts.verification||'not_required'}})
      }
      let file=join(DIST,url.pathname)
      if(!extname(url.pathname)||!existsSync(file)) file=join(DIST,'index.html')
      return route.fulfill({body:readFileSync(file),headers:{'content-type':MIME[extname(file)]||'application/octet-stream'}})
    }
    if(url.host!=='e2e.supabase.test') return route.fulfill({status:204,body:''})
    const cors={'access-control-allow-origin':'*','access-control-expose-headers':'content-range','access-control-allow-methods':'GET,HEAD,POST,OPTIONS','access-control-allow-headers':req.headers()['access-control-request-headers']||'authorization,apikey,content-type,prefer,x-client-info'}
    if(method==='OPTIONS') return route.fulfill({status:204,headers:cors,body:''})
    state.requests.push({method,path:url.pathname,query:url.search})
    if(opts.unconfirmed&&url.pathname==='/auth/v1/token') return route.fulfill({status:400,headers:cors,json:{code:'email_not_confirmed',error_code:'email_not_confirmed',msg:'Email not confirmed'}})
    if(url.pathname==='/auth/v1/resend') {
      state.resends.push(req.postDataJSON())
      if(opts.resendGate&&state.resends.length===1) await opts.resendGate.promise
      if(opts.resendFail&&state.resends.length===1) return route.fulfill({status:500,headers:cors,json:{msg:'smtp down'}})
      return route.fulfill({headers:cors,json:{}})
    }
    if(url.pathname.startsWith('/auth/')) return route.fulfill({headers:cors,json:user})
    if(url.pathname==='/rest/v1/rpc/get_tenant_login_name') return route.fulfill({headers:cors,json:TENANT.name})
    if(!['GET','HEAD','OPTIONS'].includes(method)) {state.writes.push(url.pathname);return route.fulfill({status:500,json:{message:'Unexpected write'}})}
    const table=url.pathname.slice('/rest/v1/'.length)
    const scoped=url.searchParams.get('tenant_id')==='eq.'+TENANT.id
    const guideQuery=scoped&&(method==='HEAD'||(table==='service_logs'&&url.searchParams.get('select')==='id'&&url.searchParams.has('price_charged')))
    if(guideQuery) {
      state.reads.push({table,method})
      if(state.fail) return route.fulfill({status:503,headers:cors,json:{message:'simulated failure'}})
      if(method==='HEAD') {
        const n=table==='profiles'?state.barbers:url.searchParams.get('category')==='eq.producto'?state.products:state.services
        return route.fulfill({status:200,headers:{...cors,'content-range':'*/'+n},body:''})
      }
      return route.fulfill({headers:cors,json:state.attention?[{id:'completed-service'}]:[]})
    }
    const rows={profiles:[profile],tenants:[TENANT],service_logs:[],shifts:[],services_catalog:[],daily_expenses:[]}[table]||[]
    if(method==='HEAD') return route.fulfill({status:200,headers:{...cors,'content-range':'*/'+rows.length},body:''})
    if((req.headers().accept||'').includes('vnd.pgrst.object')) return route.fulfill({headers:cors,json:rows[0]||null})
    return route.fulfill({headers:cors,json:rows})
  })
  const page=await context.newPage()
  try {
    await fn(page,state)
    assert.deepEqual(state.writes,[],'Onboarding must not send database mutations')
    scenarios++
    console.log('  ✓',name)
  } catch (error) {
    // Synthetic test only; capture UI + request shapes to diagnose the failing seam.
    console.error('FAILED:',name,await page.locator('body').innerText().catch(()=>''),JSON.stringify(state.requests))
    throw error
  } finally { await context.close() }
}

try {
  for(const width of [390,1280]) {
    await scenario('Owner explicitly opens guide; progress refresh and navigation at '+width+'px',{width},async(page,state)=>{
      await page.goto('/login?tenant=synthetic-shop&setup=1')
      await page.getByRole('heading',{name:'Primeros pasos',exact:true}).waitFor()
      await page.getByText('2 de 3',{exact:true}).waitFor()
      assert.ok(state.reads.length>=4)
      assert.equal(await page.getByRole('link',{name:'Cargar productos'}).getAttribute('href'),'/owner/services')
      assert.equal(await page.getByRole('link',{name:'Administrar equipo'}).getAttribute('href'),'/owner/barbers')
      assert.equal(await page.getByText('Opcional',{exact:true}).count(),1)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'horizontal overflow')
      state.attention=true
      await page.getByRole('button',{name:'Actualizar progreso'}).click()
      await page.getByText('3 de 3',{exact:true}).waitFor()
      await page.getByRole('link',{name:'Volver al panel'}).click()
      await page.waitForURL('**/owner/live')
      await page.getByTestId('owner-setup').waitFor({state:'detached'})
    })
  }
  await scenario('Solo owner with no employees is ready to work; products optional',{works:true,barbers:0},async(page)=>{
    await page.goto('/owner/setup')
    await page.getByText('2 de 3',{exact:true}).waitFor()
    assert.equal(await page.getByRole('link',{name:'Ir a mi panel de barbero'}).getAttribute('href'),'/barber/dashboard')
  })
  await scenario('Failure shows retry rather than pretending setup is empty',{},async(page,state)=>{
    state.fail=true
    await page.goto('/owner/setup')
    await page.getByRole('alert').getByText('No pudimos comprobar el progreso.').waitFor()
    assert.equal(await page.getByText('0 de 3',{exact:true}).count(),0)
    state.fail=false
    await page.getByRole('button',{name:'Reintentar'}).click()
    await page.getByText('2 de 3',{exact:true}).waitFor()
  })
  await scenario('Ordinary owner login unchanged',{},async(page,state)=>{
    await page.goto('/login?tenant=synthetic-shop')
    await page.waitForURL('**/owner/live')
    await page.getByTestId('owner-setup').waitFor({state:'detached'})
    assert.equal(state.reads.length,0)
  })
  await scenario('Wrong shop link cannot redirect into onboarding for another tenant',{},async(page)=>{
    await page.goto('/login?tenant=other&setup=1')
    await page.waitForURL('**/owner/live')
    await page.getByTestId('owner-setup').waitFor({state:'detached'})
  })
  await scenario('Barber role keeps usual home even with setup query',{role:'barber'},async(page)=>{
    await page.goto('/login?tenant=synthetic-shop&setup=1')
    await page.waitForURL('**/barber/dashboard')
    await page.getByTestId('owner-setup').waitFor({state:'detached'})
  })
  await scenario('Public registration four steps submit exact configuration, then explicit guide link',{session:false},async(page,state)=>{
    await page.goto('/register')
    await page.getByLabel('Nombre de tu barbería').fill('Synthetic shop')
    for (const [name,mode] of [[/lo que corto es todo mío/,'barber_owner100'],[/cobro comisión como un barbero más/,'barber_rules'],[/No, solo administro/,'manager']]) {
      await page.getByRole('radio',{name}).check()
      await page.waitForFunction(m=>JSON.parse(sessionStorage.getItem('barberos-registration-setup-v1')||'{}').mode===m,mode,{timeout:5000})
    }
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByLabel('Precio en pesos ($)',{exact:true}).fill('12000')
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByLabel('Barbero (%)',{exact:true}).fill('70')
    await page.getByRole('checkbox',{name:/Confirmo que los precios/}).check()
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByLabel('Tu nombre completo').fill('Synthetic owner')
    await page.getByLabel('Teléfono de contacto').fill('0000000000')
    await page.getByLabel('Correo electrónico').fill('test@example.invalid')
    await page.getByLabel('Contraseña (mínimo 8 caracteres)',{exact:true}).fill('fake-E2E-password')
    await page.getByLabel('Confirmar contraseña',{exact:true}).fill('fake-E2E-password')
    if (LEGAL_READY) await page.getByRole('checkbox',{name:/Acepto los términos/}).check()
    else assert.equal(await page.getByRole('checkbox',{name:/Acepto los términos/}).count(),0,'P-7: sin textos aprobados no se pide aceptar nada')
    assert.ok(await page.evaluate(()=>!(sessionStorage.getItem('barberos-registration-setup-v1')||'').includes('fake-E2E-password')))
    await page.getByRole('button',{name:'Crear mi barbería',exact:true}).click()
    await page.getByRole('heading',{name:'¡Tu barbería está lista!'}).waitFor()
    assert.deepEqual(state.registration.setup.services,[{name:'Corte',base_price:12000,duration_min:30}])
    assert.deepEqual(state.registration.setup.commission_rules.rules,[{from_service:1,to_service:null,barber_pct:70,owner_pct:30}])
    assert.equal(state.registration.setup.owner_mode,'manager')
    assert.equal(state.registration.website,'','A person never fills the anti-bot field')
    if (LEGAL_READY) {
      assert.equal(state.registration.accept_terms,true)
      assert.match(state.registration.terms_version,/^\d{4}-\d{2}-\d{2}\+[0-9a-f]{12}$/)
    } else {
      assert.equal('accept_terms' in state.registration,false,'P-7: no se envía aceptación de textos sin publicar')
    }
    assert.equal(await page.getByTestId('email-verification-pending').count(),0,'sin verificación activada no se pide confirmar el correo')
    await page.getByRole('button',{name:'Ingresar y empezar'}).click()
    await page.waitForURL('**/login?tenant=synthetic-shop&setup=1')
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('barberos-registration-setup-v1')),null)
  })
  await scenario(LEGAL_READY?'Términos y privacidad: páginas publicadas y enlazadas desde el registro':'Términos y privacidad sin aprobar: no se publican ni se enlazan',{session:false},async(page)=>{
    for (const [path,heading] of [['/terminos','Términos y condiciones'],['/privacidad','Política de privacidad']]) {
      await page.goto(path)
      if (LEGAL_READY) {
        await page.getByRole('heading',{name:heading}).waitFor()
        assert.equal(await page.getByText(/\[|A COMPLETAR|borrador/i).count(),0,'sin corchetes ni borrador')
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'sin scroll horizontal')
      } else {
        await page.waitForURL(url=>url.pathname==='/')
        assert.equal(await page.getByRole('heading',{name:heading}).count(),0)
      }
    }
    await page.goto('/register')
    for (const step of ['Nombre de tu barbería']) await page.getByLabel(step).fill('Synthetic shop')
    await page.getByRole('radio',{name:/No, solo administro/}).check()
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByLabel('Precio en pesos ($)',{exact:true}).fill('12000')
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByRole('checkbox',{name:/Confirmo que los precios/}).check()
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByLabel('Tu nombre completo').waitFor()
    if (LEGAL_READY) {
      assert.equal(await page.getByRole('link',{name:'términos y condiciones'}).getAttribute('href'),'/terminos')
      assert.equal(await page.getByRole('link',{name:'política de privacidad'}).getAttribute('href'),'/privacidad')
    } else {
      assert.equal(await page.getByRole('link',{name:/términos|privacidad/i}).count(),0)
    }
  })
  await scenario('Verificación de correo activada: el alta pide confirmar y se puede reenviar',{session:false,verification:'pending'},async(page,state)=>{
    await page.goto('/register')
    await page.getByLabel('Nombre de tu barbería').fill('Synthetic shop')
    await page.getByRole('radio',{name:/No, solo administro/}).check()
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByLabel('Precio en pesos ($)',{exact:true}).fill('12000')
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByRole('checkbox',{name:/Confirmo que los precios/}).check()
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByLabel('Tu nombre completo').fill('Synthetic owner')
    await page.getByLabel('Teléfono de contacto').fill('0000000000')
    await page.getByLabel('Correo electrónico').fill('test@example.invalid')
    await page.getByLabel('Contraseña (mínimo 8 caracteres)',{exact:true}).fill('fake-E2E-password')
    await page.getByLabel('Confirmar contraseña',{exact:true}).fill('fake-E2E-password')
    if (LEGAL_READY) await page.getByRole('checkbox',{name:/Acepto los/}).check()
    await page.getByRole('button',{name:'Crear mi barbería',exact:true}).click()
    await page.getByTestId('email-verification-pending').waitFor()
    await page.getByText(/Te enviamos un correo a test@example.invalid/).waitFor()
    assert.equal(state.resends.length,1)
    assert.equal(state.resends[0].type,'signup')
    assert.equal(state.resends[0].email,'test@example.invalid')
    await page.getByRole('button',{name:'Reenviar correo'}).click()
    await page.waitForTimeout(200)
    assert.equal(state.resends.length,2,'reenvío')
  })
  const completeRegistration=async page=>{
    await page.goto('/register')
    await page.getByLabel('Nombre de tu barbería').fill('Synthetic shop')
    await page.getByRole('radio',{name:/No, solo administro/}).check()
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByLabel('Precio en pesos ($)',{exact:true}).fill('12000')
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByRole('checkbox',{name:/Confirmo que los precios/}).check()
    await page.getByRole('button',{name:'Continuar',exact:true}).click()
    await page.getByLabel('Tu nombre completo').fill('Synthetic owner')
    await page.getByLabel('Teléfono de contacto').fill('0000000000')
    await page.getByLabel('Correo electrónico').fill('test@example.invalid')
    await page.getByLabel('Contraseña (mínimo 8 caracteres)',{exact:true}).fill('fake-E2E-password')
    await page.getByLabel('Confirmar contraseña',{exact:true}).fill('fake-E2E-password')
    if (LEGAL_READY) await page.getByRole('checkbox',{name:/Acepto los/}).check()
    await page.getByRole('button',{name:'Crear mi barbería',exact:true}).click()
  }
  // P-3 (auditoría OpenAI 21/12): respuestas reales del servidor, con su forma exacta.
  await scenario('Correo ya registrado (409): no vuelve al paso del enlace, conserva datos y guía al ingreso o a soporte (P-3)',
    {session:false,createTenant:{status:409,json:{error:'Ya hay una cuenta con este correo. Si ya creaste tu barbería, ingresá desde el login. Si el registro anterior quedó incompleto, escribinos a soporte.',reason:'email_taken'}}},async(page)=>{
    await completeRegistration(page)
    const alert=page.getByRole('alert')
    await alert.getByText(/Ya hay una cuenta con este correo/).waitFor()
    assert.doesNotMatch(await alert.innerText(),/enlace/,'no habla del enlace')
    assert.equal(await page.getByLabel('Correo electrónico').inputValue(),'test@example.invalid','sigue en el paso de la cuenta, con los datos')
    assert.equal(await page.getByLabel('Tu nombre completo').inputValue(),'Synthetic owner')
    assert.equal(await page.getByLabel('Nombre de tu barbería').count(),0,'no volvió al paso 1')
    const help=page.getByTestId('signup-email-taken')
    assert.equal(await help.getByRole('link',{name:'Ir al ingreso'}).getAttribute('href'),'/login')
    assert.match(await help.getByRole('link',{name:'Escribir a soporte'}).getAttribute('href'),/^https:\/\/wa\.me\//)
  })
  await scenario('Enlace ocupado (409 slug_taken): vuelve al paso del enlace con su mensaje (P-3)',
    {session:false,createTenant:{status:409,json:{error:'Ese enlace ya está en uso. Elegí otro.',reason:'slug_taken'}}},async(page)=>{
    await completeRegistration(page)
    await page.getByRole('alert').getByText('Ese enlace ya está en uso. Elegí otro.').waitFor()
    assert.equal(await page.getByLabel('Nombre de tu barbería').inputValue(),'Synthetic shop','paso 1 con los datos')
  })
  {
    const reference='0b6f3c1e-1d2a-4c5b-9e8f-7a6b5c4d3e2f'
    await scenario('Resultado incierto (500 con referencia): muestra el código y cómo llegar a soporte (P-3)',
      {session:false,createTenant:{status:500,json:{error:'No pudimos confirmar si tu barbería se creó. No reintentes con el mismo correo: escribinos a soporte con este código.',reason:'support',reference}}},async(page)=>{
      await completeRegistration(page)
      await page.getByRole('alert').getByText(/escribinos a soporte con este código/).waitFor()
      assert.equal(await page.getByTestId('signup-reference').innerText(),reference,'el código se ve')
      const link=page.getByTestId('signup-support').getByRole('link',{name:/soporte por WhatsApp/})
      const href=await link.getAttribute('href')
      assert.match(href,/^https:\/\/wa\.me\/542966785213\?text=/)
      assert.ok(decodeURIComponent(href).includes(reference),'el mensaje a soporte lleva el código')
      assert.equal(await page.getByLabel('Correo electrónico').inputValue(),'test@example.invalid','conserva los datos')
      assert.doesNotMatch(await page.getByRole('alert').innerText(),/No se guardó nada/)
    })
  }
  {
    let release; const gate={promise:new Promise(r=>{release=r})}
    await scenario('Alta creada se muestra aunque el correo tarde (P-6)',{session:false,verification:'pending',resendGate:gate},async(page,state)=>{
      await completeRegistration(page)
      await page.getByTestId('email-verification-pending').waitFor()
      await page.getByText('¡Tu barbería está lista!').waitFor()
      await page.getByText(/Estamos enviando el correo de confirmación/).waitFor()
      assert.equal(state.resends.length,1,'el envío está en curso, no bloquea el éxito')
      release()
      await page.getByText(/Te enviamos un correo a test@example.invalid/).waitFor()
    })
  }
  await scenario('Si falla el envío del correo, el alta sigue confirmada y se puede reenviar (P-6)',{session:false,verification:'pending',resendFail:true},async(page,state)=>{
    await completeRegistration(page)
    await page.getByText('¡Tu barbería está lista!').waitFor()
    await page.getByText(/No pudimos enviar el correo/).waitFor()
    await page.getByRole('button',{name:'Reenviar correo'}).click()
    await page.getByText(/Te enviamos un correo a test@example.invalid/).waitFor()
    assert.equal(state.resends.length,2)
  })
  await scenario('Login con correo sin confirmar: explica y permite reenviar',{session:false,unconfirmed:true},async(page,state)=>{
    await page.goto('/login?tenant=synthetic-shop')
    await page.locator('input[type=email]').fill('test@example.invalid')
    await page.locator('input[type=password]').fill('fake-E2E-password')
    await page.locator('button[type=submit]').click()
    await page.getByText(/Todavía no confirmaste tu correo/).waitFor()
    await page.getByTestId('resend-confirmation').click()
    await page.getByText(/Te enviamos un correo/).waitFor()
    assert.equal(state.resends.length,1)
    assert.equal(state.resends[0].email,'test@example.invalid')
    assert.equal(state.resends[0].type,'signup')
  })
} finally {await browser.close()}
console.log('Owner onboarding E2E:',scenarios,'scenarios passed')
