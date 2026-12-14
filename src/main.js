import { createClient } from '@supabase/supabase-js'
import './style.css'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
const db = url && key ? createClient(url, key) : null
const $ = (s, root=document) => root.querySelector(s)
const state = { user:null, games:[], schedules:[], gameId:'', date:new Date().toISOString().slice(0,10), page:'home', history:[], results:[], profile:null, numbers:[] }
const dayNumber = d => { const n = new Date(d+'T12:00:00').getDay(); return n===0?7:n }
const dateLabel = d => new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date(d+'T12:00:00'))
const safe = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const ball = n => String(n).padStart(2,'0')
const initials = s => (s||'U').slice(0,1).toUpperCase()

function brand(){return '<a class="brand" href="#" data-go="home"><span class="brand-mark">HT</span><span>HOMME <b>TALENTUEUX</b></span></a>'}
function publicPage(){
 $('#app').innerHTML=`
 <div class="public">
  <header class="topbar">${brand()}<nav><a href="#fonctionnalites">Fonctionnalités</a><a href="#jeux">Nos jeux</a><a href="#prudence">Responsabilité</a></nav><div class="top-actions"><button class="btn ghost" data-auth="login">Se connecter</button><button class="btn gold" data-auth="signup">Créer un compte <span>↗</span></button></div></header>
  <main>
   <section class="hero wrap"><div class="hero-copy"><div class="eyebrow"><i></i> OUTIL D'ANALYSE & DE COMBINAISONS</div><h1>Les chiffres méritent<br><em>une analyse.</em></h1><p>Explorez les historiques de tirages, consultez les statistiques vérifiées et composez vos sélections dans une interface claire et professionnelle.</p><div class="hero-actions"><button class="btn gold large" data-auth="signup">Commencer maintenant <span>→</span></button><button class="btn outline large" data-auth="login">J'ai déjà un compte</button></div><div class="micro-note">✦ Des données lisibles. Des choix éclairés. Aucune promesse de gain.</div></div>
   <div class="hero-art"><div class="halo"></div><div class="machine-card"><div class="machine-head"><span>APERÇU DE LA MACHINE</span><b>DÉMO</b></div><div class="machine-demo"><div class="orbit"></div><div class="core">HT</div><span class="demo-ball d1">08</span><span class="demo-ball d2">17</span><span class="demo-ball d3">32</span><span class="demo-ball d4">49</span><span class="demo-ball d5">71</span></div><div class="machine-foot"><span>HOMME TALENTUEUX</span><span>ANALYSE · HISTORIQUE</span></div></div><div class="float-chip chip-a">✦ Analyse structurée</div><div class="float-chip chip-b"><b>90</b><small>boules illustratives</small></div></div></section>
   <section class="features wrap" id="fonctionnalites"><div><span>◷</span><b>Historique</b><small>Retrouvez vos sélections</small></div><div><span>⌁</span><b>Analyse</b><small>Fréquences et statistiques</small></div><div><span>◎</span><b>Résultats</b><small>Résultats vérifiés</small></div></section>
   <section class="games wrap" id="jeux"><div class="eyebrow">UN ESPACE, PLUSIEURS UNIVERS</div><h2>Choisissez votre <em>jeu.</em></h2><p>Les formats sont activés uniquement après vérification des règles officielles.</p><div class="game-grid"><article><small>01</small><h3>Loto national</h3><p>Togo · Calendrier à confirmer</p><b>Règles en vérification</b></article><article><small>02</small><h3>Loto international</h3><p>Formats selon le pays et l'organisateur</p><b>Règles en vérification</b></article><article><small>03</small><h3>Loto 5/90</h3><p>Format à confirmer</p><b>Règles en vérification</b></article></div></section>
   <section class="warning wrap" id="prudence"><span>!</span><div><b>Les statistiques ne prédisent pas les tirages.</b><p>Les tirages sont aléatoires. Les fréquences passées ne garantissent aucun résultat futur. HOMME TALENTUEUX est un outil d'analyse et de préparation, pas une promesse de gain.</p></div></section>
  </main><footer class="public-footer wrap">${brand()}<span>© 2026 HOMME TALENTUEUX · Utilisez cet outil avec responsabilité.</span></footer>
 </div>`
}
function authPage(mode){
 const signup=mode==='signup'
 $('#app').innerHTML=`<main class="auth-screen"><button class="back" data-back>← Retour à l'accueil</button><section class="auth-card">${brand()}<div class="eyebrow">${signup?'REJOIGNEZ-NOUS':'BON RETOUR'}</div><h1>${signup?'Créer votre compte':'Se connecter'}</h1><p>${signup?'Accédez à votre espace personnel.':'Retrouvez votre espace personnel.'}</p><form id="auth-form"><label>Adresse e-mail<input name="email" type="email" required autocomplete="email" placeholder="vous@exemple.com"></label><label>Mot de passe<input name="password" type="password" minlength="8" required autocomplete="${signup?'new-password':'current-password'}" placeholder="8 caractères minimum"></label><button class="btn gold large full" type="submit">${signup?'Créer mon compte':'Me connecter'} <span>→</span></button><div id="auth-message" class="message"></div></form><div class="switch">${signup?'Déjà inscrit ?':'Pas encore de compte ?'} <button data-auth="${signup?'login':'signup'}">${signup?'Se connecter':'Créer un compte'}</button></div></section><p class="auth-foot">Les tirages sont aléatoires · Aucun gain garanti</p></main>`
}
async function loadData(){
 const [g,h,p]=await Promise.all([
  db.from('lottery_games').select('*').eq('is_active',true).order('name'),
  db.from('generated_combinations').select('id,target_date,requested_count,generation_mode,numbers,created_at,lottery_games(name)').order('created_at',{ascending:false}).limit(50),
  db.from('profiles').select('*').eq('id',state.user.id).maybeSingle()
 ])
 state.games=g.data||[];state.history=h.data||[];state.profile=p.data||null
 if(!state.gameId&&state.games.length)state.gameId=state.games[0].id
 await loadSchedules()
}
async function loadSchedules(){
 const game=state.games.find(g=>g.id===state.gameId)
 if(!game){state.schedules=[];return}
 const {data}=await db.from('draw_schedules').select('*').eq('game_id',game.id).eq('weekday',dayNumber(state.date)).eq('is_active',true).order('draw_time')
 state.schedules=data||[]
}
function privatePage(){
 const game=state.games.find(g=>g.id===state.gameId)
 const page=state.page
 const body=page==='home'?homeContent(game):page==='history'?historyContent():page==='results'?resultsContent():profileContent()
 $('#app').innerHTML=`<div class="private"><header class="private-top">${brand()}<div class="account"><span class="avatar">${initials(state.user.email)}</span><span>${safe(state.user.email)}</span><button class="icon-btn" data-logout title="Déconnexion">↪</button></div></header><main class="dashboard">${body}</main><nav class="bottom-nav"><button class="${page==='home'?'active':''}" data-page="home"><span>⌂</span>Accueil</button><button class="${page==='history'?'active':''}" data-page="history"><span>◷</span>Historique</button><button class="${page==='results'?'active':''}" data-page="results"><span>◎</span>Résultats</button><button class="${page==='profile'?'active':''}" data-page="profile"><span>♙</span>Profil</button></nav><footer class="private-foot">HOMME TALENTUEUX <span>Les tirages sont aléatoires · Aucun gain garanti</span></footer></div>`
}
function heading(kicker,title,sub){return `<section class="dash-heading"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1><p>${sub}</p></div><span class="secure">● ESPACE SÉCURISÉ</span></section>`}
function homeContent(game){
 return heading('ESPACE PERSONNEL','Votre espace <em>d’analyse.</em>','Configurez votre sélection, puis consultez les combinaisons disponibles.')+`
 <section class="panel generator"><div class="panel-head"><div><div class="eyebrow">GÉNÉRATEUR DE COMBINAISONS</div><h2>Préparez votre tirage</h2></div><span class="spark">✧</span></div>
 <div class="machine-stage"><div class="machine-ring"></div><div class="machine-center">HT</div><span class="stage-ball sb1">08</span><span class="stage-ball sb2">24</span><span class="stage-ball sb3">51</span><small>MACHINE D'ANALYSE</small></div>
 <div class="controls"><label>01 · NOMBRE DE BOULES<input id="count" type="number" min="1" max="90" value="5"><small>Entrez le nombre souhaité.</small></label><label>02 · DATE DU TIRAGE<input id="date" type="date" value="${state.date}"><small id="date-label">${safe(dateLabel(state.date))}</small></label><label>03 · SÉLECTION DU TIRAGE<select id="schedule" ${state.schedules.length?'':'disabled'}><option value="">${state.schedules.length?'Choisir un tirage':'Aucun horaire vérifié pour cette date'}</option>${state.schedules.map(s=>`<option value="${s.id}">${safe(s.draw_label)} ${s.draw_time?'· '+s.draw_time.slice(0,5):''}</option>`).join('')}</select><small>La liste suit la date sélectionnée.</small></label><label>JEU SÉLECTIONNÉ<select id="game">${state.games.map(g=>`<option value="${g.id}" ${g.id===state.gameId?'selected':''}>${safe(g.name)}</option>`).join('')}</select><small>Formats soumis à validation.</small></label></div>
 <div class="mode"><b>MODE DE TRAVAIL</b><label><input type="radio" name="mode" value="analysis" checked> Analyse historique</label><label><input type="radio" name="mode" value="random"> Aléatoire</label></div>
 <button class="launch" id="launch" ${!game||!game.rules_confirmed?'disabled':''}>✦ &nbsp; LANCER <span>→</span></button><p class="launch-note">${game&&!game.rules_confirmed?'Ce jeu attend la confirmation de ses règles officielles.':'Sélectionnez une date et un tirage disponible.'}</p></section>
 <section class="panel result-panel"><div class="panel-head"><div><div class="eyebrow">VOTRE SÉLECTION</div><h2>Résultat de la combinaison</h2></div><span class="result-count">${state.numbers.length} boule(s)</span></div><div class="result-zone">${state.numbers.length?state.numbers.map(n=>`<span class="result-ball">${ball(n)}</span>`).join(''):'<div class="empty"><span>◎</span><b>Vos boules apparaîtront ici</b><small>Configurez les paramètres ci-dessus. Le générateur sera disponible après validation des règles officielles.</small></div>'}</div><p class="fine-print">Les statistiques décrivent uniquement les résultats historiques vérifiés. Elles ne prédisent pas les prochains tirages.</p></section>`
}
function historyContent(){
 return heading('VOTRE ACTIVITÉ','Votre <em>historique.</em>','Retrouvez les combinaisons enregistrées dans votre compte.')+`<section class="panel list-panel"><div class="list-head"><h2>Combinaisons sauvegardées</h2><span>${state.history.length} entrée(s)</span></div>${state.history.length?state.history.map(h=>`<article class="history-item"><div><b>${safe(h.lottery_games?.name||'Jeu')}</b><small>${safe(h.target_date)} · ${h.generation_mode==='analysis'?'Analyse historique':'Aléatoire'}</small></div><div class="history-balls">${(h.numbers||[]).map(n=>`<span>${ball(n)}</span>`).join('')}</div></article>`).join(''):'<div class="empty-list">Aucune combinaison enregistrée pour le moment.</div>'}</section>`
}
function resultsContent(){
 return heading('DONNÉES OFFICIELLES','Les <em>résultats.</em>','Seuls les résultats contrôlés et vérifiés seront affichés ici.')+`<section class="panel list-panel"><div class="list-head"><h2>Résultats vérifiés</h2><span>Source contrôlée</span></div><div class="empty-list">Aucun résultat officiel vérifié n'est encore enregistré. Nous n'afficherons pas de données inventées.</div></section>`
}
function profileContent(){
 return heading('VOTRE COMPTE','Mon <em>profil.</em>','Informations de votre espace personnel.')+`<section class="panel profile"><div class="profile-avatar">${initials(state.user.email)}</div><div><small>ADRESSE E-MAIL</small><b>${safe(state.user.email)}</b></div><div><small>IDENTIFIANT</small><b class="uid">${safe(state.user.id)}</b></div><button class="btn outline" data-logout>Se déconnecter</button></section>`
}
async function launch(){
 const game=state.games.find(g=>g.id===state.gameId),count=Number($('#count')?.value),date=$('#date')?.value,schedule=$('#schedule')?.value,mode=$('input[name="mode"]:checked')?.value||'analysis'
 if(!game?.rules_confirmed){alert('Les règles officielles de ce jeu doivent être confirmées avant toute génération.');return}
 if(!Number.isInteger(count)||count<1||count>(game.max_number-game.min_number+1)){alert('Saisissez un nombre de boules valide.');return}
 if(!date||!schedule){alert('Choisissez une date et un tirage disponible.');return}
 const button=$('#launch');button.disabled=true;button.textContent='ANALYSE EN COURS…'
 const {data:past,error}=await db.from('official_draw_results').select('numbers').eq('game_id',game.id).eq('verification_status','verified')
 if(error){alert('Impossible de charger les résultats vérifiés.');button.disabled=false;return}
 let pool=[]
 if(mode==='analysis'){
  if(!past?.length){alert('Aucun résultat officiel vérifié disponible pour analyser ce jeu.');button.disabled=false;return}
  const freq={};past.forEach(row=>(row.numbers||[]).forEach(n=>freq[n]=(freq[n]||0)+1))
  pool=Array.from({length:game.max_number-game.min_number+1},(_,i)=>game.min_number+i).sort((a,b)=>(freq[b]||0)-(freq[a]||0)||a-b)
 }else{
  pool=Array.from({length:game.max_number-game.min_number+1},(_,i)=>game.min_number+i)
  for(let i=pool.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}
 }
 state.numbers=pool.slice(0,count).sort((a,b)=>a-b)
 const {error:saveError}=await db.from('generated_combinations').insert({user_id:state.user.id,game_id:game.id,draw_schedule_id:schedule,target_date:date,requested_count:count,generation_mode:mode,numbers:state.numbers,analysis_snapshot:mode==='analysis'?{source:'official_draw_results',verified_draws:past.length}:{source:'random'}})
 if(saveError)alert('La sélection a été calculée, mais son enregistrement a échoué.')
 await loadData();privatePage()
}
document.addEventListener('click',async e=>{
 const auth=e.target.closest('[data-auth]')?.dataset.auth
 if(auth)authPage(auth)
 if(e.target.closest('[data-back]'))publicPage()
 const page=e.target.closest('[data-page]')?.dataset.page
 if(page){state.page=page;privatePage()}
 if(e.target.closest('[data-logout]')){await db.auth.signOut();state.user=null;publicPage()}
 if(e.target.closest('#launch'))launch()
 if(e.target.closest('[data-go]')){e.preventDefault();state.page='home';privatePage()}
})
document.addEventListener('change',async e=>{
 if(e.target.id==='game'){state.gameId=e.target.value;await loadSchedules();privatePage()}
 if(e.target.id==='date'){state.date=e.target.value;await loadSchedules();privatePage()}
})
document.addEventListener('submit',async e=>{
 if(e.target.id!=='auth-form')return
 e.preventDefault()
 const form=new FormData(e.target),email=form.get('email'),password=form.get('password'),signup=e.target.querySelector('button').textContent.includes('Créer')
 const msg=$('#auth-message');msg.textContent='Connexion en cours…'
 if(!db){msg.textContent='La configuration du service est incomplète.';return}
 const res=signup?await db.auth.signUp({email,password}):await db.auth.signInWithPassword({email,password})
 if(res.error){msg.textContent=res.error.message;return}
 if(signup&&!res.data.session){msg.textContent='Compte créé. Vérifiez votre e-mail pour confirmer votre inscription.';return}
 if(res.data.user){state.user=res.data.user;await loadData();privatePage()}
})
async function init(){
 if(!db){publicPage();return}
 const {data:{session}}=await db.auth.getSession()
 if(session?.user){state.user=session.user;await loadData();privatePage()}else publicPage()
 db.auth.onAuthStateChange(async(_event,session)=>{
  if(session?.user){state.user=session.user;await loadData();privatePage()}else{state.user=null;publicPage()}
 })
}
init()
