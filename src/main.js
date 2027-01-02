import { createClient } from '@supabase/supabase-js'
import './style.css'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
const db = url && key ? createClient(url, key) : null
const $ = (s, root=document) => root.querySelector(s)
const state = { user:null, games:[], schedules:[], gameId:'', date:new Date().toISOString().slice(0,10), page:'home', history:[], profile:null, numbers:[], selectedSubscription:null, paymentNotice:'', paymentNetworks:[], paymentNetworkError:'', isAdmin:false, adminQueue:[], adminSchedules:[], subscriptionRequired:false, paywallDismissed:false, hasFreeAccess:false, isGenerating:false, generationStartedAt:0, generationController:null, generationToken:0 }
const dayNumber = d => { const n = new Date(d+'T12:00:00').getDay(); return n===0?7:n }
const dateLabel = d => new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date(d+'T12:00:00'))
const safe = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const ball = n => String(n).padStart(2,'0')
const initials = s => (s||'U').slice(0,1).toUpperCase()
const normalizePhone = value => {
 let phone = String(value ?? '').trim().replace(/[^\d+]/g,'')
 if(phone.startsWith('00')) phone = '+' + phone.slice(2)
 if(!phone.startsWith('+')) phone = phone.startsWith('228') ? '+' + phone : '+228' + phone
 return phone
}

function brand(){return '<a class="brand" href="#" data-go="home"><span class="brand-mark"><img src="/brand-icon.svg" alt=""></span><span class="brand-label">HOMME <b>TALENTUEUX</b><small>ANALYSE &amp; SÉLECTION</small></span></a>'}
function publicPage(){
 $('#app').innerHTML=`
 <div class="public">
  <header class="topbar">${brand()}<nav><a href="#fonctionnalites">Fonctionnalités</a><a href="#jeux">Nos jeux</a><a href="#prudence">Responsabilité</a></nav><div class="top-actions"><button class="btn ghost" data-auth="login">Se connecter</button><button class="btn gold" data-auth="signup">Créer un compte <span>↗</span></button></div></header>
  <main>
   <section class="hero wrap"><div class="hero-copy"><div class="eyebrow"><i></i> OUTIL D'ANALYSE & DE COMBINAISONS</div><h1>Les chiffres méritent<br><em>une analyse.</em></h1><p>Explorez les historiques de tirages, consultez les statistiques vérifiées et composez vos sélections dans une interface claire et professionnelle.</p><div class="hero-actions"><button class="btn gold large" data-auth="signup">Commencer maintenant <span>→</span></button><button class="btn outline large" data-auth="login">J'ai déjà un compte</button></div><div class="micro-note">✦ Des données lisibles. Des choix éclairés. Aucune promesse de gain.</div></div>
   <div class="hero-art"><div class="halo"></div><div class="hero-machine-frame"><img class="hero-machine-art" src="/lottery-machine.svg" alt="Machine de loto professionnelle avec globe transparent et boules numérotées de 1 à 90"></div><div class="float-chip chip-a">✦ Machine interactive</div><div class="float-chip chip-b"><b>90</b><small>numéros intégrés</small></div></div></section>
   <section class="features wrap" id="fonctionnalites"><div><span>◷</span><b>Historique</b><small>Retrouvez vos sélections</small></div><div><span>⌁</span><b>Analyse</b><small>Fréquences et statistiques</small></div></section>

   <section class="warning wrap" id="prudence"><span>!</span><div><b>Les statistiques ne prédisent pas les tirages.</b><p>Les tirages sont aléatoires. Les fréquences passées ne garantissent aucun résultat futur. HOMME TALENTUEUX est un outil d'analyse et de préparation, pas une promesse de gain.</p></div></section>
  </main><footer class="public-footer wrap">${brand()}<span>© 2026 HOMME TALENTUEUX · Utilisez cet outil avec responsabilité.</span></footer>
 </div>`
}
function authPage(mode){
 const signup=mode==='signup'
 $('#app').innerHTML='<main class="auth-screen"><button class="back" data-back>← Retour à l’accueil</button><section class="auth-card">'+brand()+'<div class="eyebrow">'+(signup?'REJOIGNEZ-NOUS':'BON RETOUR')+'</div><h1>'+(signup?'Créer votre compte':'Se connecter')+'</h1><p>'+(signup?'Inscrivez-vous avec votre numéro de téléphone.':'Connectez-vous avec votre numéro et votre mot de passe.')+'</p><form id="auth-form" data-mode="'+mode+'">'+(signup?'<label>Nom complet<input name="display_name" required autocomplete="name" placeholder="Votre nom"></label>':'')+'<label>Numéro de téléphone<input name="phone" type="tel" required autocomplete="tel" placeholder="+228 90 00 00 00"></label><label>Mot de passe<input name="password" type="password" minlength="8" required autocomplete="'+(signup?'new-password':'current-password')+'" placeholder="8 caractères minimum"></label>'+(signup?'<label>Confirmer le mot de passe<input name="password_confirm" type="password" minlength="8" required autocomplete="new-password" placeholder="Répétez le mot de passe"></label>':'')+'<button class="btn gold large full" type="submit">'+(signup?'Créer mon compte':'Me connecter')+' <span>→</span></button><div id="auth-message" class="message"></div></form><div class="switch">'+(signup?'Déjà inscrit ?':'Pas encore de compte ?')+' <button data-auth="'+(signup?'login':'signup')+'">'+(signup?'Se connecter':'Créer un compte')+'</button></div><small class="auth-hint">Inscription par téléphone. Aucun e-mail requis.</small></section><p class="auth-foot">Les tirages sont aléatoires · Aucun gain garanti</p></main>'
}
async function loadData(){
 const [g,h,p]=await Promise.all([
  db.from('lottery_games').select('*').eq('is_active',true).order('name'),
  db.from('generated_combinations').select('id,target_date,requested_count,generation_mode,numbers,analysis_snapshot,created_at,lottery_games(name)').order('created_at',{ascending:false}).limit(50),
  db.from('profiles').select('*').eq('id',state.user.id).maybeSingle()
 ])
 state.games=g.data||[];state.history=h.data||[];state.profile=p.data||null
 const {data:freeAccess,error:freeAccessError}=await db.rpc('has_free_generation_access')
 if(freeAccessError)throw new Error('Impossible de vérifier les accès gratuits du compte.')
 state.hasFreeAccess=Boolean(freeAccess)
 if(!state.gameId&&state.games.length)state.gameId=state.games.find(g=>g.slug==='loto-national')?.id||state.games[0].id
 await loadSchedules()
 const {data:adminData,error:adminError}=await db.functions.invoke('admin-results',{body:{action:'status'}})
 state.isAdmin=!adminError&&Boolean(adminData?.ok)
 state.adminQueue=state.isAdmin?(adminData.inbox||[]):[]
 state.adminSchedules=state.isAdmin?(adminData.schedules||[]):[]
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
 const body=page==='home'?homeContent(game):page==='history'?historyContent():page==='subscriptions'?subscriptionContent():page==='admin'&&state.isAdmin?adminContent():profileContent()
 $('#app').innerHTML=`<div class="private"><header class="private-top">${brand()}<div class="account"><span class="avatar">${initials(state.profile?.display_name||state.user.phone||"U")}</span><span class="account-name"><b>${safe(state.profile?.display_name||"Mon espace")}</b><small>${safe(state.user.phone||"Compte personnel")}</small></span><button class="icon-btn" data-logout title="Déconnexion">↪</button></div></header><main class="dashboard">${body}</main>${page==='home'&&state.subscriptionRequired&&!state.paywallDismissed?subscriptionGateModal():''}<nav class="bottom-nav"><button class="${page==='home'?'active':''}" data-page="home"><span>⌂</span>Accueil</button><button class="${page==='history'?'active':''}" data-page="history"><span>◷</span>Historique</button><button class="${page==='subscriptions'?'active':''}" data-page="subscriptions"><span>◇</span>Abonnement</button><button class="${page==='profile'?'active':''}" data-page="profile"><span>♙</span>Profil</button></nav><footer class="private-foot">HOMME TALENTUEUX <span>Les tirages sont aléatoires · Aucun gain garanti</span></footer></div>`
}
function subscriptionGateModal(){
 return '<div class="subscription-gate-backdrop"><section class="subscription-gate-modal" role="dialog" aria-modal="true" aria-labelledby="subscription-gate-title"><button class="subscription-gate-close" type="button" data-dismiss-subscription aria-label="Fermer">×</button><div class="eyebrow">ACCÈS MEMBRES</div><h2 id="subscription-gate-title">Débloquez la génération</h2><p>Un abonnement actif est nécessaire pour lancer vos combinaisons.</p><button class="btn gold" type="button" data-go-subscriptions>Prendre un abonnement <span>→</span></button></section></div>'
}
function heading(kicker,title,sub){return `<section class="dash-heading"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1><p>${sub}</p></div><span class="secure">● ESPACE SÉCURISÉ</span></section>`}
function gameSelector(){
 const options=state.games.map(g=>{
  const ready=Boolean(g.rules_confirmed)&&Number.isInteger(g.min_number)&&Number.isInteger(g.max_number)
  const active=g.id===state.gameId
  const lonato=g.slug==='loto-national'
  const mark=lonato?'<img src="/lonato-logo.svg" alt="LONATO">':'<span class="game-option-symbol">'+(g.slug==='loto-5-90'?'5/90':'INT')+'</span>'
  return '<button type="button" class="game-option '+(active?'active ':'')+(ready?'':'pending')+'" data-select-game="'+safe(g.id)+'" '+(ready?'':'disabled aria-disabled="true"')+'>'+mark+'<span class="game-option-copy"><b>'+safe(lonato?'TOGO · LONATO':g.name)+'</b><small>'+(ready?'Jeu disponible':'Règles en vérification')+'</small></span><span class="game-option-state">'+(active?'Sélectionné':ready?'Choisir':'Bientôt')+'</span></button>'
 }).join('')
 return '<section class="game-picker"><div class="game-picker-heading"><span class="eyebrow">JEUX DISPONIBLES</span><small>Choisissez votre loterie</small></div><div class="game-picker-options">'+(options||'<p>Aucun jeu n’est encore configuré.</p>')+'</div></section>'
}
function homeContent(game){
 const day=dayNumber(state.date)
 const weekdays=[['1','Lundi'],['2','Mardi'],['3','Mercredi'],['4','Jeudi'],['5','Vendredi'],['6','Samedi'],['7','Dimanche']]
 return heading('ESPACE PERSONNEL','Votre espace <em>d’analyse.</em>','Configurez le jour, le tirage et le nombre de boules à afficher.')+
 '<section class="panel generator"><div class="panel-head"><div><div class="eyebrow">GÉNÉRATEUR DE COMBINAISONS</div><h2>Préparez votre sélection</h2></div><span class="spark">✧</span></div>'+
 '<div class="machine-stage real-machine"><img class="machine-art" src="/lottery-machine.svg" alt="Machine professionnelle de loto avec boules animées et panneau numéroté de 1 à 90"><div class="machine-output">'+(state.numbers.length?state.numbers.map((n,i)=>'<span class="ejected-ball" style="--i:'+i+'">'+ball(n)+'</span>').join(''):'<span class="output-hint">VOS BOULES APPARAÎTRONT ICI</span>')+'</div><span class="machine-caption">MACHINE DE SÉLECTION · HOMME TALENTUEUX</span></div>'+
 '<div class="controls vertical-controls"><label>01 · NOMBRE DE BOULES<input id="count" type="number" min="1" max="90" value="3" placeholder="Ex. 5"><small>Choisissez le nombre de boules à sélectionner.</small></label><label>02 · JOUR DU TIRAGE<select id="weekday">'+weekdays.map(w=>'<option value="'+w[0]+'" '+(Number(w[0])===day?'selected':'')+'>'+w[1]+'</option>').join('')+'</select><small>Sélectionnez le jour souhaité.</small></label><label>03 · TIRAGE DU JOUR<select id="schedule" '+(state.schedules.length?'':'disabled')+'><option value="">'+(state.schedules.length?'Choisir le tirage':'Aucun tirage prévu ce jour')+'</option>'+state.schedules.map(s=>'<option value="'+s.id+'">'+safe(s.draw_label)+' · '+(s.draw_time?s.draw_time.slice(0,5):'')+'</option>').join('')+'</select><small>Les tirages disponibles dépendent du jour choisi.</small></label></div>'+
 '<button class="launch" id="launch" '+(!game||!game.rules_confirmed||!state.schedules.length?'disabled':'')+'>✦ &nbsp; LANCER <span>→</span></button><p class="launch-note">'+(game&&!game.rules_confirmed?'Les règles du jeu doivent encore être validées avant d’activer la génération.':'Les boules sont classées à partir des résultats officiels vérifiés. Aucun tirage aléatoire de remplacement.')+'</p><div id="launch-feedback" class="message" role="status" aria-live="polite"></div>'+'</section>'+
 '<section class="panel result-panel"><div class="panel-head"><div><div class="eyebrow">VOTRE SÉLECTION</div><h2>Les boules sélectionnées</h2></div><span class="result-count">'+state.numbers.length+' boule(s)</span></div><div class="result-zone">'+(state.numbers.length?state.numbers.map(n=>'<span class="result-ball">'+ball(n)+'</span>').join(''):'<div class="empty"><span>◎</span><b>Les boules apparaîtront ici</b><small>Lancez une sélection pour afficher vos boules.</small></div>')+'</div></section>'
}
function historyContent(){
 return heading('VOTRE ACTIVITÉ','Votre <em>historique.</em>','Retrouvez les combinaisons enregistrées dans votre compte.')+`<section class="panel list-panel"><div class="list-head"><h2>Combinaisons sauvegardées</h2><span>${state.history.length} entrée(s)</span><button class="btn outline" type="button" data-clear-history>Effacer</button></div>${state.history.length?state.history.map(h=>{const meta=h.analysis_snapshot||{};const method=h.generation_mode==='historical'?'Analyse historique pondérée':h.generation_mode==='analysis'?'Analyse historique':'Sélection';const sample=meta.verified_sample_count?` · ${meta.verified_sample_count} résultats analysés`:'';return `<article class="history-item"><div><b>${safe(h.lottery_games?.name||'Jeu')}</b><small>${safe(h.target_date)} · ${method}${sample}</small></div><div class="history-balls">${(h.numbers||[]).map(n=>`<span>${ball(n)}</span>`).join('')}</div></article>`}).join(''):'<div class="empty-list">Aucune combinaison enregistrée pour le moment.</div>'}</section>`
}
function adminContent(){
 const games=state.games.filter(g=>g.is_active);
 const weekdays=['','Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi','Dimanche'];
 const queue=state.adminQueue||[];
 const gameOptions=games.map(g=>'<option value="'+safe(g.id)+'">'+safe(g.name)+'</option>').join('');
 const scheduleOptions=state.adminSchedules.map(s=>'<option value="'+safe(s.id)+'">'+safe(weekdays[Number(s.weekday)]+' · '+s.draw_label+' · '+(s.draw_time||'').slice(0,5))+'</option>').join('');
 const cards=queue.map(item=>{
  const extracted=Array.isArray(item.extracted_draws)?item.extracted_draws:[];
  const first=extracted[0]||{};
  const extractedNumbers=Array.isArray(first.numbers)?first.numbers.join(', '):'';
  const suggestedGame=games.find(g=>g.slug===first.game_slug)||games[0];
  const suggestedSchedule=state.adminSchedules.find(s=>s.id===first.schedule_id);
  const date=first.draw_date||state.date;
  const image=item.image_url?'<img class="admin-result-image" src="'+safe(item.image_url)+'" alt="Image du résultat importé">':'<div class="admin-image-missing">Image privée non disponible</div>';
  const errors=Array.isArray(item.validation_errors)&&item.validation_errors.length?'<ul class="admin-errors">'+item.validation_errors.map(e=>'<li>'+safe(e)+'</li>').join('')+'</ul>':'';
  return '<article class="panel admin-review-card" data-admin-card="'+safe(item.id)+'"><div class="admin-review-head"><div><span class="eyebrow">À CONTRÔLER · '+safe(item.extraction_status)+'</span><h3>Image importée</h3><small>'+safe(item.received_at||'')+'</small></div><span class="admin-review-status">'+safe(item.extraction_status)+'</span></div>'+image+
   (extracted.length?'<div class="admin-ai-suggestion"><b>Lecture proposée par l’IA</b><p>'+extracted.map(d=>safe(d.draw_label||'Tirage')+': '+safe((d.numbers||[]).join(', '))).join(' · ')+'</p></div>':(item.extraction_status==='queued'||item.extraction_status==='extracting'?'<p class="admin-waiting">Analyse IA en attente. La lecture apparaîtra ici après le passage du moteur.</p>':'<p class="admin-waiting">Aucune lecture exploitable. Vérifiez les numéros manuellement ou rejetez cette image.</p>'))+
   errors+
   (item.extraction_status==='imported'?'<p class="admin-published-note">Résultat déjà publié et enregistré dans l’historique.</p>':
   item.extraction_status==='rejected'?'<p class="admin-waiting">Image rejetée.</p>':
   '<div class="admin-review-fields"><label>Jeu<select name="game_id">'+games.map(g=>'<option value="'+safe(g.id)+'" '+(g.id===suggestedGame?.id?'selected':'')+'>'+safe(g.name)+'</option>').join('')+'</select></label><label>Date du tirage<input name="draw_date" type="date" value="'+safe(date)+'"></label><label>Tirage<select name="draw_schedule_id">'+state.adminSchedules.map(s=>'<option value="'+safe(s.id)+'" '+(s.id===suggestedSchedule?.id?'selected':'')+'>'+safe(weekdays[Number(s.weekday)]+' · '+s.draw_label+' · '+(s.draw_time||'').slice(0,5))+'</option>').join('')+'</select></label><label>Numéros extraits / corrigés<input name="numbers" value="'+safe(extractedNumbers)+'" placeholder="Ex. 04, 12, 28, 39, 51"></label><label>Numéros bonus (facultatif)<input name="bonus_numbers" placeholder="Ex. 07, 18"></label><label>N° du tirage (facultatif)<input name="draw_number" type="number" min="1" placeholder="Numéro officiel"></label></div><div class="admin-review-actions"><button class="btn gold" type="button" data-publish-result="'+safe(item.id)+'">Vérifier et publier</button><button class="btn outline" type="button" data-reject-result="'+safe(item.id)+'">Rejeter</button></div>')+'</article>'
 }).join('');
 return heading('ADMINISTRATION','Gestion des <em>résultats.</em>','Seul le compte administrateur peut importer, contrôler et publier les résultats.')+
 '<section class="panel admin-upload-panel"><div class="panel-head"><div><div class="eyebrow">IMPORT MANUEL WHATSAPP</div><h2>Importer une image de résultat</h2></div><span class="spark">▣</span></div><form id="admin-upload-form"><div class="admin-upload-fields"><label>Jeu<select name="game_id" required>'+gameOptions+'</select></label><label>Date du tirage<input name="draw_date" type="date" value="'+safe(state.date)+'" required></label><label>Tirage<select name="draw_schedule_id" required>'+scheduleOptions+'</select></label><label class="admin-file-label">Image WhatsApp (JPG, PNG, WEBP)<input name="image" type="file" accept="image/jpeg,image/png,image/webp" required><small>Image nette, maximum 500 Ko pour l’analyse IA.</small></label></div><button class="btn gold large" type="submit" id="admin-upload-submit">Importer et analyser l’image →</button><div id="admin-upload-message" class="message" role="status"></div></form></section>'+
 '<section class="admin-queue-section"><div class="list-head"><h2>Images à vérifier</h2><span>'+queue.length+' élément(s)</span><button class="btn outline" type="button" data-admin-refresh>Actualiser</button></div>'+(cards||'<div class="empty-list">Aucune image importée pour le moment.</div>')+'</section>'+
 '<p class="admin-retention-note">Après publication, le résultat reste visible publiquement pendant 3 jours. Il est ensuite masqué automatiquement, mais conservé dans la base historique pour les analyses de Boules IA.</p>';
}
function profileContent(){
 const p=state.profile||{}
 return heading('VOTRE COMPTE','Mon <em>profil.</em>','Gérez les informations de votre compte.')+'<form class="panel profile" id="profile-form"><div class="profile-avatar">'+initials(p.display_name||state.user.phone||'U')+'</div><label>Nom complet<input name="display_name" value="'+safe(p.display_name||'')+'" placeholder="Votre nom" required></label><label>Adresse e-mail<input name="contact_email" type="email" autocomplete="email" value="'+safe(p.contact_email||'')+'" placeholder="vous@exemple.com"><small class="profile-email-note">Vous pouvez l’enregistrer ici ou saisir une adresse directement au moment du paiement.</small></label><button class="btn gold" type="submit">Enregistrer mon profil</button><div id="profile-message" class="message"></div><button class="btn outline" type="button" data-logout>Se déconnecter</button></form>'+(state.isAdmin?'<section class="panel admin-entry"><div><b>Administration</b><small>Importer et vérifier les résultats officiels.</small></div><button class="btn outline" type="button" data-page="admin">Ouvrir le tableau admin →</button></section>':'')
}
function subscriptionContent(){
 const monthly=state.selectedSubscription==='month-1',quarterly=state.selectedSubscription==='month-4',p=state.profile||{};
 const selected=monthly?'1 mois · 2 000 F CFA':quarterly?'4 mois · 7 500 F CFA':'';
 const pending=localStorage.getItem('ht_pending_payment');
 const pendingCheckout=localStorage.getItem('ht_pending_checkout_url')||'';
 const savedName=String(p.display_name||'').trim().split(/\s+/).filter(Boolean);
 const firstName=savedName.shift()||'';
 const lastName=savedName.join(' ');
 const savedPhone=normalizePhone(state.user?.phone||p.contact_phone||'');
 const localPhone=savedPhone.startsWith('+228')?savedPhone.slice(4):'';
 const networkOptions=state.paymentNetworks.map(n=>'<option value="'+safe(n.code)+'">'+safe(n.name)+'</option>').join('');
 const networkPlaceholder=state.paymentNetworkError?'Opérateurs indisponibles':'Chargement des opérateurs…';
 return heading('OFFRES & ACCÈS','Votre <em>abonnement.</em>','Choisissez une formule puis payez directement depuis votre téléphone.')+
 (state.paymentNotice?'<div class="panel payment-notice" role="status">'+safe(state.paymentNotice)+'</div>':'')+
 '<section class="subscription-grid"><article class="panel subscription-card"><div class="eyebrow">FORMULE MENSUELLE</div><h2>1 mois</h2><div class="subscription-price">2 000 <small>F CFA</small></div><p>Une formule valable pendant 30 jours.</p><button class="btn gold large full '+(monthly?'selected':'')+'" data-subscribe="month-1">Choisir cette formule</button></article><article class="panel subscription-card"><div class="eyebrow">FORMULE ÉCONOMIQUE</div><h2>4 mois</h2><div class="subscription-price">7 500 <small>F CFA</small></div><p>Une formule valable pendant 120 jours.</p><button class="btn gold large full '+(quarterly?'selected':'')+'" data-subscribe="month-4">Choisir cette formule</button></article></section>'+
 (selected?'<form class="panel payment-form" id="subscription-payment-form" data-plan="'+(monthly?'month-1':'month-4')+'"><div class="eyebrow">PAIEMENT MOBILE MONEY</div><h2>'+selected+'</h2>'+
 '<div class="payment-country"><span class="payment-flag">🇹🇬</span><span><small>PAYS DE PAIEMENT</small><strong>Togo</strong></span><b>+228 · XOF</b></div>'+
 '<div class="payment-name-grid"><label>Prénom<input name="first_name" required autocomplete="given-name" value="'+safe(firstName)+'" placeholder="Votre prénom"></label><label>Nom<input name="last_name" required autocomplete="family-name" value="'+safe(lastName)+'" placeholder="Votre nom"></label></div>'+
 '<label>Adresse e-mail<input name="customer_email" type="email" required autocomplete="email" value="'+safe(p.contact_email||state.user?.email||'')+'" placeholder="vous@exemple.com"></label>'+
 '<label>Opérateur mobile<select id="customer-network" name="network" required '+(state.paymentNetworks.length?'':'disabled')+'><option value="">'+(state.paymentNetworkError?'Opérateurs indisponibles':(state.paymentNetworks.length?'Choisir votre opérateur':networkPlaceholder))+'</option>'+networkOptions+'</select></label>'+
 '<div id="network-status" class="payment-hint">'+(state.paymentNetworkError?safe(state.paymentNetworkError):'Choisissez le portefeuille Mobile Money qui recevra la demande de paiement.')+'</div>'+
 '<label>Numéro Mobile Money<div class="phone-field"><span>+228</span><input name="customer_phone" type="tel" inputmode="numeric" maxlength="12" required autocomplete="tel-national" value="'+safe(localPhone)+'" placeholder="90 00 00 00"></div></label>'+
 '<button class="btn gold large full" type="submit" id="start-payment" '+(state.paymentNetworks.length?'':'disabled')+'>Payer '+(monthly?'2 000':'7 500')+' F CFA <span>→</span></button><div id="payment-message" class="message" role="status" aria-live="polite"></div>'+
 '<small class="auth-hint">Une demande de paiement sera envoyée sur votre téléphone. Votre abonnement sera activé après confirmation du paiement par SasPay.</small></form>':'')+
 (pending?'<section class="panel payment-pending"><h2>Paiement en attente</h2><p>Validez la demande sur votre téléphone (notification ou menu USSD), puis vérifiez le statut ici.</p>'+(pendingCheckout?'<a class="btn outline" href="'+safe(pendingCheckout)+'" target="_blank" rel="noopener noreferrer">Ouvrir la page sécurisée SasPay</a>':'')+'<button class="btn outline" id="verify-payment" type="button" data-verify-payment>Vérifier mon paiement</button><div id="verify-message" class="message"></div></section>':'');
}

async function refreshAdminQueue(){
 const {data,error}=await db.functions.invoke('admin-results',{body:{action:'status'}});
 if(error||!data?.ok){state.isAdmin=false;state.adminQueue=[];return false}
 state.isAdmin=true;state.adminQueue=data.inbox||[];state.adminSchedules=data.schedules||[];return true
}

async function functionErrorMessage(error,fallback){
 try{
  const response=error?.context;
  if(response&&typeof response.clone==='function'){
   const body=await response.clone().json();
   if(body?.error)return String(body.error);
   if(body?.message)return String(body.message);
  }
 }catch{}
 return error?.message||fallback;
}

async function loadPaymentNetworks(){
 const select=$('#customer-network');
 if(!select||!db||!state.user)return;
 select.disabled=true;
 select.innerHTML='<option value="">Chargement des opérateurs…</option>';
 const status=$('#network-status');
 const button=$('#start-payment');
 if(button)button.disabled=true;
 try{
  const {data,error}=await db.functions.invoke('saspay-subscriptions',{body:{action:'networks'}});
  if(error||!data?.ok||!Array.isArray(data.networks)){
   const message=data?.error||(error?await functionErrorMessage(error,'Impossible de charger les opérateurs Mobile Money.'):'Impossible de charger les opérateurs Mobile Money.');
   state.paymentNetworkError=message;
   state.paymentNetworks=[];
   select.innerHTML='<option value="">Opérateurs indisponibles</option>';
   if(status)status.textContent=message;
   return;
  }
  state.paymentNetworks=data.networks;
  state.paymentNetworkError='';
  select.innerHTML='<option value="">Choisir votre opérateur</option>'+state.paymentNetworks.map(n=>'<option value="'+safe(n.code)+'">'+safe(n.name)+'</option>').join('');
  select.disabled=state.paymentNetworks.length===0;
  if(status)status.textContent=state.paymentNetworks.length?'Choisissez votre opérateur Mobile Money.':'Aucun opérateur togolais actif n’est actuellement retourné par SasPay.';
 }catch(error){
  const message=error?.message||'Connexion à SasPay impossible pour charger les opérateurs.';
  state.paymentNetworkError=message;
  state.paymentNetworks=[];
  select.innerHTML='<option value="">Opérateurs indisponibles</option>';
  if(status)status.textContent=message;
 }finally{
  if(button)button.disabled=state.paymentNetworks.length===0;
 }
}

const GENERATION_TIMEOUT_MS=18000;

function resetGenerationInterface(message=''){
 state.generationController?.abort();
 state.generationController=null;
 state.isGenerating=false;
 state.generationStartedAt=0;
 state.generationToken=(state.generationToken||0)+1;
 const button=$('#launch');
 if(button){
  button.disabled=false;
  button.innerHTML='✦ &nbsp; LANCER <span>→</span>';
 }
 const feedback=$('#launch-feedback');
 if(message&&feedback)feedback.textContent=message;
}

function recoverSuspendedGeneration(){
 if(!state.isGenerating)return;
 const elapsed=Date.now()-(state.generationStartedAt||0);
 if(!state.generationStartedAt||elapsed>GENERATION_TIMEOUT_MS){
  resetGenerationInterface('La précédente demande a été interrompue pendant la pause. Vous pouvez relancer la génération.');
 }
}

window.addEventListener('pagehide',()=>{
 if(state.isGenerating){
  resetGenerationInterface('La demande précédente a été arrêtée à la fermeture de la page. Vous pouvez relancer la génération.');
 }
});

window.addEventListener('pageshow',recoverSuspendedGeneration);
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState==='visible')recoverSuspendedGeneration();
});

async function launch(){
 const game=state.games.find(g=>g.id===state.gameId),count=Number($('#count')?.value),date=state.date,schedule=$('#schedule')?.value;
 if(!game?.rules_confirmed){alert('Les règles officielles de ce jeu doivent être confirmées avant toute génération.');return}
 if(!Number.isInteger(count)||count<1||count>(game.max_number-game.min_number+1)){alert('Saisissez un nombre de boules valide.');return}
 if(!date||!schedule){alert('Choisissez un jour et un tirage disponible.');return}

 // A restored browser/PWA page can retain a disabled button after being suspended.
 recoverSuspendedGeneration();
 if(state.isGenerating)return;

 const button=$('#launch'),feedback=$('#launch-feedback');
 if(!button)return;

 state.isGenerating=true;
 state.generationToken=(state.generationToken||0)+1;
 const runToken=state.generationToken;
 const generationController=new AbortController();
 state.generationController=generationController;
 state.generationStartedAt=Date.now();
 const generationTimeout=setTimeout(()=>generationController.abort(),GENERATION_TIMEOUT_MS);

 button.disabled=true;
 button.textContent='PRÉPARATION…';

 try{
  if(!state.hasFreeAccess){
   const now=new Date().toISOString();
   const {data:activeSubscription,error:subscriptionError}=await db.from('user_subscriptions')
    .select('id')
    .eq('user_id',state.user.id)
    .eq('status','active')
    .lte('starts_at',now)
    .gt('ends_at',now)
    .limit(1)
    .maybeSingle()
    .abortSignal(generationController.signal);
   if(runToken!==state.generationToken)return;
   if(subscriptionError)throw subscriptionError;
   if(!activeSubscription){
    state.subscriptionRequired=true;state.paywallDismissed=false;privatePage();return;
   }
  }

  state.subscriptionRequired=false;
  const currentButton=$('#launch');
  if(currentButton)currentButton.textContent='ANALYSE EN COURS…';

  const {data:numbers,error}=await db.rpc('get_shared_draw_numbers',{
   p_game_id:game.id,
   p_schedule_id:schedule,
   p_draw_date:date,
   p_count:count
  }).abortSignal(generationController.signal);

  if(runToken!==state.generationToken)return;
  if(error)throw error;
  if(!Array.isArray(numbers)||numbers.length!==count){
   throw new Error('Le serveur n’a pas renvoyé le nombre de boules demandé. Réessayez.');
  }

  // Display the balls immediately; the personal-history save must not delay them.
  state.numbers=numbers;
  privatePage();

  const snapshot={
   source:'official_draw_results',
   shared:true,
   algorithm_version:'historical_frequency_normalized_v2',
   random_fallback:false,
   note:'Classement fondé sur les résultats officiels vérifiés disponibles et normalisés selon le format.'
  };

  // Save history after the result has appeared; this step is not allowed to block the UI.
  try{
   const {data:saved,error:saveError}=await db.from('generated_combinations')
    .insert({
     user_id:state.user.id,
     game_id:game.id,
     draw_schedule_id:schedule,
     target_date:date,
     requested_count:count,
     generation_mode:'analysis',
     numbers,
     analysis_snapshot:snapshot
    })
    .select('id,target_date,requested_count,generation_mode,numbers,analysis_snapshot,created_at,lottery_games(name)')
    .single()
    .abortSignal(generationController.signal);

   if(runToken!==state.generationToken)return;
   if(!saveError&&saved)state.history=[saved,...state.history].slice(0,50);
   else if(saveError)console.warn('Historique personnel non enregistré:',saveError.message);
  }catch(saveError){
   if(runToken===state.generationToken&&!generationController.signal.aborted){
    console.warn('Historique personnel non enregistré:',saveError?.message||saveError);
   }
  }
 }catch(error){
  if(runToken!==state.generationToken)return;
  const aborted=generationController.signal.aborted||error?.name==='AbortError';
  const raw=aborted
   ? 'La demande a dépassé le délai de réponse ou a été interrompue. Vous pouvez relancer la génération.'
   : (error?.message||'Impossible de préparer la sélection.');
  if(/abonnement actif requis|subscription required|abonnement/i.test(raw)){
   state.subscriptionRequired=true;state.paywallDismissed=false;privatePage();
  }else{
   const currentFeedback=$('#launch-feedback')||feedback;
   if(currentFeedback)currentFeedback.textContent=raw;
   else alert(raw);
  }
 }finally{
  clearTimeout(generationTimeout);
  if(runToken===state.generationToken){
   state.generationController=null;
   state.isGenerating=false;
   state.generationStartedAt=0;
   const current=$('#launch');
   if(current){
    current.disabled=!game?.rules_confirmed||!state.schedules.length;
    current.innerHTML='✦ &nbsp; LANCER <span>→</span>';
   }
  }
 }
}

async function verifyPendingPayment(automatic=false){
 const paymentId=localStorage.getItem('ht_pending_payment');
 const button=$('#verify-payment');
 const message=$('#verify-message');
 if(!paymentId){
  const text='Aucun paiement en attente à vérifier.';
  if(automatic)state.paymentNotice=text;else if(message)message.textContent=text;
  return;
 }
 if(button){button.disabled=true;button.textContent='Vérification…';}
 try{
  const {data,error}=await db.functions.invoke('saspay-subscriptions',{body:{action:'verify',payment_id:paymentId}});
  if(error||!data?.ok){
   const text=data?.error||(error?await functionErrorMessage(error,'Vérification impossible. Réessayez dans un instant.'):'Vérification impossible. Réessayez dans un instant.');
   if(automatic)state.paymentNotice=text;else if(message)message.textContent=text;
   return;
  }
  const status=String(data.status||'PENDING').toUpperCase();
  if(status==='SUCCESS'){
   localStorage.removeItem('ht_pending_payment');localStorage.removeItem('ht_pending_checkout_url');
   state.paymentNotice='Paiement confirmé. Votre abonnement est activé.';
   state.subscriptionRequired=false;state.paywallDismissed=false;
   state.page='subscriptions';
   await loadData();
   privatePage();
   return;
  }
  if(['FAILED','CANCELLED','EXPIRED'].includes(status)){
   localStorage.removeItem('ht_pending_payment');localStorage.removeItem('ht_pending_checkout_url');
   state.paymentNotice='Le paiement n’a pas été confirmé. Vous pouvez choisir une formule pour recommencer.';
   state.page='subscriptions';
   privatePage();
   return;
  }
  const text='Le paiement est encore en attente chez SasPay. Terminez la validation puis vérifiez à nouveau.';
  if(automatic)state.paymentNotice=text;else if(message)message.textContent=text;
 }catch(err){
  const text=err?.message||'Une erreur est survenue pendant la vérification du paiement.';
  if(automatic)state.paymentNotice=text;else if(message)message.textContent=text;
 }finally{
  const currentButton=$('#verify-payment');
  if(currentButton){currentButton.disabled=false;currentButton.textContent='Vérifier mon paiement';}
 }
}

document.addEventListener('click',async e=>{
 const auth=e.target.closest('[data-auth]')?.dataset.auth
 if(auth)authPage(auth)
 if(e.target.closest('[data-back]'))publicPage()
 const page=e.target.closest('[data-page]')?.dataset.page
 if(page){state.page=page;privatePage();if(page==='subscriptions')await loadPaymentNetworks()}
 const selectGame=e.target.closest('[data-select-game]');
 if(selectGame){const selected=state.games.find(g=>g.id===selectGame.dataset.selectGame);if(selected&&selected.rules_confirmed&&Number.isInteger(selected.min_number)&&Number.isInteger(selected.max_number)){state.gameId=selected.id;state.numbers=[];await loadSchedules();privatePage()}}
 if(e.target.closest('[data-logout]')){const button=e.target.closest('[data-logout]');if(button){button.disabled=true;button.setAttribute('aria-busy','true')}const {error}=await db.auth.signOut({scope:'local'});if(error){if(button){button.disabled=false;button.removeAttribute('aria-busy')}alert('La déconnexion a échoué : '+error.message);return}state.user=null;state.numbers=[];state.page='home';state.history=[];state.profile=null;state.hasFreeAccess=false;publicPage()}
 if(e.target.closest('[data-clear-history]')){if(confirm('Effacer tout votre historique ?')){const {error}=await db.from('generated_combinations').delete().eq('user_id',state.user.id);if(error){alert(error.message);return}await loadData();privatePage()}}
 if(e.target.closest('[data-admin-refresh]')){await refreshAdminQueue();privatePage();return}
 const publishButton=e.target.closest('[data-publish-result]');
 if(publishButton){
  const card=publishButton.closest('[data-admin-card]'),get=name=>card?.querySelector('[name="'+name+'"]')?.value||'';
  const parse=name=>get(name).split(/[;,\\s]+/).map(v=>Number(v)).filter(Number.isFinite);
  publishButton.disabled=true;publishButton.textContent='Publication…';
  const {data,error}=await db.functions.invoke('admin-results',{body:{action:'publish',inbox_id:publishButton.dataset.publishResult,game_id:get('game_id'),draw_schedule_id:get('draw_schedule_id'),draw_date:get('draw_date'),numbers:parse('numbers'),bonus_numbers:parse('bonus_numbers'),draw_number:get('draw_number')}});
  if(error||!data?.ok){alert(data?.error||await functionErrorMessage(error,'Publication impossible.'));publishButton.disabled=false;publishButton.textContent='Vérifier et publier';return}
  alert('Résultat publié. Il restera visible pendant 3 jours.');await loadData();state.page='admin';privatePage();return
 }
 const rejectButton=e.target.closest('[data-reject-result]');
 if(rejectButton){
  if(!confirm('Rejeter cette image ?'))return;
  const {data,error}=await db.functions.invoke('admin-results',{body:{action:'reject',inbox_id:rejectButton.dataset.rejectResult}});
  if(error||!data?.ok){alert(data?.error||'Rejet impossible.');return}
  await loadData();state.page='admin';privatePage();return
 }
 if(e.target.closest('[data-verify-payment]')){await verifyPendingPayment(false);return}
 const chosen=e.target.closest('[data-subscribe]');if(chosen){state.selectedSubscription=chosen.dataset.subscribe;state.paymentNotice='';privatePage();document.querySelector('#subscription-payment-form')?.scrollIntoView({behavior:'smooth',block:'start'});await loadPaymentNetworks()}
 if(e.target.closest('[data-dismiss-subscription]')){state.subscriptionRequired=false;state.paywallDismissed=true;privatePage();return}
 if(e.target.closest('[data-go-subscriptions]')){state.subscriptionRequired=false;state.paywallDismissed=false;state.page='subscriptions';state.paymentNotice='Choisissez un abonnement pour débloquer la génération.';privatePage();await loadPaymentNetworks();return}
 if(e.target.closest('#launch'))launch()
 if(e.target.closest('[data-go]')){e.preventDefault();state.page='home';privatePage()}
})
document.addEventListener('change',async e=>{
 if(e.target.id==='weekday'){
  const wanted=Number(e.target.value),d=new Date((state.date||new Date().toISOString().slice(0,10))+'T12:00:00'),current=d.getDay()===0?7:d.getDay();
  d.setDate(d.getDate()+((wanted-current+7)%7));state.date=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  await loadSchedules();privatePage()
 }
})
document.addEventListener('submit',async e=>{
 if(e.target.id==='admin-upload-form'){
  e.preventDefault();
  const form=e.target,button=$('#admin-upload-submit'),message=$('#admin-upload-message');
  const file=form.querySelector('input[name="image"]')?.files?.[0];
  if(!file){if(message)message.textContent='Choisissez une image.';return}
  if(file.size>500*1024){if(message)message.textContent='L’image doit peser au maximum 500 Ko.';return}
  const {data:{session}}=await db.auth.getSession();
  if(!session?.access_token){if(message)message.textContent='Votre session a expiré. Reconnectez-vous.';return}
  button.disabled=true;button.textContent='Envoi de l’image…';
  try{
   const formData=new FormData(form);formData.set('action','upload');
   const response=await fetch(url+'/functions/v1/admin-results',{method:'POST',headers:{'Authorization':'Bearer '+session.access_token,'apikey':key},body:formData});
   const result=await response.json().catch(()=>({}));
   if(!response.ok||!result.ok)throw new Error(result.error||'Import impossible.');
   alert(result.message||'Image importée. Analyse en attente.');
   await loadData();state.page='admin';privatePage();
  }catch(error){if(message)message.textContent=error?.message||'Erreur pendant l’import.';button.disabled=false;button.textContent='Importer et analyser l’image →'}
  return;
 }
 if(e.target.id==='subscription-payment-form'){
  e.preventDefault();
  const form=new FormData(e.target),msg=$('#payment-message'),button=$('#start-payment');
  const payload={
   action:'create',
   plan_id:e.target.dataset.plan,
   first_name:String(form.get('first_name')||'').trim(),
   last_name:String(form.get('last_name')||'').trim(),
   customer_email:String(form.get('customer_email')||'').trim().toLowerCase(),
   country:'TG',
   network:String(form.get('network')||''),
   customer_phone:normalizePhone(form.get('customer_phone'))
  };
  if(!payload.first_name||!payload.last_name){msg.textContent='Renseignez votre prénom et votre nom.';return}
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.customer_email)){msg.textContent='Entrez une adresse e-mail valide.';return}
  if(!payload.network){msg.textContent='Choisissez votre opérateur Mobile Money.';return}
  if(!/^\+228\d{8}$/.test(payload.customer_phone)){msg.textContent='Entrez un numéro togolais valide de 8 chiffres.';return}
  button.disabled=true;button.textContent='Envoi de la demande…';msg.textContent='Connexion sécurisée à SasPay…';
  try{
   const {data,error}=await db.functions.invoke('saspay-subscriptions',{body:payload});
   if(error||!data?.ok){
    msg.textContent=data?.error||(error?await functionErrorMessage(error,'SasPay n’a pas accepté la demande. Réessayez.'):'SasPay n’a pas accepté la demande. Réessayez.');
    button.disabled=false;button.textContent='Payer '+(payload.plan_id==='month-1'?'2 000':'7 500')+' F CFA →';
    return;
   }
   localStorage.setItem('ht_pending_payment',data.payment_id);
   if(data.checkout_url)localStorage.setItem('ht_pending_checkout_url',data.checkout_url);
   else localStorage.removeItem('ht_pending_checkout_url');
   state.paymentNotice=data.message+(data.instructions?' '+data.instructions:'');
   privatePage();
   if(data.payment_mode==='hosted'&&data.checkout_url){
    const pendingMessage=$('#verify-message');
    if(pendingMessage)pendingMessage.textContent='Pour cet opérateur, SasPay exige sa page de paiement sécurisée. Ouvrez-la avec le bouton ci-dessus sans fermer HOMME TALENTUEUX.';
   }
  }catch(error){
   msg.textContent=error?.message||'Une erreur empêche de joindre SasPay. Vérifiez votre connexion puis réessayez.';
   button.disabled=false;button.textContent='Réessayer le paiement';
  }
  return;
 }
 if(e.target.id==='auth-form'){
  e.preventDefault();const form=new FormData(e.target),phone=normalizePhone(form.get('phone')),password=String(form.get('password')||''),signup=e.target.dataset.mode==='signup',msg=$('#auth-message');
  if(signup&&password!==form.get('password_confirm')){msg.textContent='Les deux mots de passe ne correspondent pas.';return}
  if(!/^\+[1-9]\d{7,14}$/.test(phone)){msg.textContent='Entrez un numéro international valide, par exemple +22890000000.';return}
  msg.textContent='Connexion en cours…';if(!db){msg.textContent='La configuration du service est incomplète.';return}
  const res=signup?await db.auth.signUp({phone,password,options:{data:{display_name:String(form.get('display_name')||'').trim()}}}):await db.auth.signInWithPassword({phone,password});
  if(res.error){msg.textContent=res.error.message;return}
  if(signup&&!res.data.session){msg.textContent='Le compte est créé, mais Supabase demande encore une confirmation du téléphone. Il faut désactiver « Confirm phone » dans les paramètres Auth pour obtenir la connexion immédiate demandée.';return}
  if(res.data.user){state.user=res.data.user;if(signup&&res.data.session){await db.from('profiles').upsert({id:res.data.user.id,display_name:String(form.get('display_name')||'').trim()})}await loadData();privatePage()}
  return
 }
 if(e.target.id==='profile-form'){
  e.preventDefault();const form=new FormData(e.target),msg=$('#profile-message');msg.textContent='Enregistrement…';
  const {error}=await db.from('profiles').upsert({id:state.user.id,display_name:String(form.get('display_name')||'').trim(),contact_email:String(form.get('contact_email')||'').trim()||null,contact_phone:String(form.get('contact_phone')||'').trim()||null,updated_at:new Date().toISOString()});
  if(error){msg.textContent='Erreur : '+error.message;return}await loadData();privatePage();return
 }
})
async function init(){
 if(!db){publicPage();return}
 const {data:{session}}=await db.auth.getSession()
 if(session?.user){
  state.user=session.user;await loadData();
  const paymentReturn=new URLSearchParams(window.location.search).get('payment')==='return';
  if(paymentReturn){state.page='subscriptions';privatePage();await verifyPendingPayment(true);privatePage();window.history.replaceState({},'',window.location.pathname);}
  else privatePage()
 }else publicPage()
 db.auth.onAuthStateChange(async(_event,session)=>{
  if(session?.user){state.user=session.user;await loadData();privatePage()}else{state.user=null;publicPage()}
 })
}
if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(err=>console.warn('PWA:',err)))}
init()
