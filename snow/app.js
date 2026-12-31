'use strict';
/* Winter road classes for CVRD Area A — public data only, no voter information. */
const BC_ROADS = [
  'https://delivery.maps.gov.bc.ca/arcgis/rest/services/whse/bcgw_pub_whse_imagery_and_base_maps/MapServer/7',
  'https://maps.gov.bc.ca/arcserver/rest/services/whse/bcgw_pub_whse_imagery_and_base_maps/MapServer/7'
];
const CVRD_ADDRESSES = 'https://maps.cvrd.ca/mapservices/rest/services/AddressBC/MapServer/0';
const ROAD_CLASSES = {
  A:{name:'High-volume route',description:'High-volume highways and commuter routes; highest winter maintenance priority.',colour:'#315ec8'},
  B:{name:'Main route',description:'Major connecting and main routes; second priority.',colour:'#078f82'},
  C:{name:'School-bus / truck route',description:'School-bus and significant industrial traffic routes.',colour:'#b48611'},
  D:{name:'Regular winter maintenance',description:'Other regularly maintained public roads.',colour:'#e9842d'},
  E:{name:'Irregular winter maintenance',description:'Other roads maintained less frequently.',colour:'#cf4e58'},
  F:{name:'No winter maintenance',description:'Roads not maintained or not open in winter under the maintenance contract.',colour:'#697683'}
};
const $=id=>document.getElementById(id);
let map,outlineLayer,roadsLayer,roadsHalo,addressPin,closeRoadDot,baseTiles;
let failedTiles=0,loadedTiles=0,mapResizeObserver,selectedRoadLayer,tileProviderIndex=0;
let roadFeatures=[],localAddresses=[],addressSuggestions=[],lastRemoteResults=[];
let roadsPending,searchTimer,searchController,searchGeneration=0,selectedAddress=null;
const AREA_ENVELOPE=[-123.598,48.529,-123.495,48.689]; // covers the Area A boundary
const ROAD_CACHE_DB='mill-bay-malahat-winter-classes';
const ROAD_CACHE_VERSION=1;
const ROAD_CACHE_KEY='official-winter-road-classes-area-a-v1';
const ROAD_REFRESH_AFTER_MS=24*60*60*1000;
let roadRefreshPromise=null,roadLoadingSince=0,roadProgressTimer=null,roadLoadingPanelTimer=null;

function normalizeText(value){return String(value||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[-.,]/g,' ').replace(/\s+/g,' ').trim();}
function normalizedAddress(value){return normalizeText(value).replace(/\bhighway\b/g,'hwy').replace(/\broad\b/g,'rd').replace(/\bstreet\b/g,'st').replace(/\bavenue\b/g,'ave').replace(/\bterrace\b/g,'terr').replace(/\bdrive\b/g,'dr');}
function sqlQuote(s){return String(s).replace(/'/g,"''");}
function classOf(value){const m=String(value||'').trim().match(/^(?:class\s*)?([a-f])(?:\b|\s|\-|$)/i);return m?m[1].toUpperCase():null;}
function setStatus(message,kind=''){const el=$('status');el.textContent=message;el.className='map-status '+kind;}
function readableDate(timestamp){
  if(!Number.isFinite(timestamp)||timestamp<=0)return 'date unknown';
  return new Intl.DateTimeFormat('en-CA',{month:'short',day:'numeric',year:'numeric'}).format(new Date(timestamp));
}
function startRoadLoadingFeedback(){
  if(roadLoadingSince)return;
  roadLoadingSince=Date.now();
  roadLoadingPanelTimer=setTimeout(()=>{
    if(!roadFeatures.length)$('roadLoading').hidden=false;
  },500);
  const update=()=>{
    if(!roadLoadingSince)return;
    const elapsed=Math.floor((Date.now()-roadLoadingSince)/1000);
    $('roadLoadingTime').textContent=elapsed+' seconds elapsed';
    $('roadLoadingEstimate').textContent=elapsed<40
      ?'First visit: allow roughly 30 seconds. Later visits should load from your device cache.'
      :'Still working. The Ministry service is taking longer than usual; please keep this page open.';
  };
  update();
  roadProgressTimer=setInterval(update,1000);
}
function finishRoadLoadingFeedback(){
  roadLoadingSince=0;
  clearTimeout(roadLoadingPanelTimer);
  clearInterval(roadProgressTimer);
  roadLoadingPanelTimer=null;
  roadProgressTimer=null;
  $('roadLoading').hidden=true;
}
function showRoadLoadError(message){
  clearTimeout(roadLoadingPanelTimer);
  clearInterval(roadProgressTimer);
  roadLoadingSince=0;
  $('roadLoading').hidden=false;
  $('roadLoading').classList.add('failed');
  $('roadLoadingTitle').textContent='Road classifications unavailable';
  $('roadLoadingEstimate').textContent=message;
  $('roadLoadingTime').textContent='Check your connection and try again.';
  $('retryRoads').hidden=false;
}
function resetRoadLoadingPanel(){
  $('roadLoading').classList.remove('failed');
  $('roadLoadingTitle').textContent='Loading winter road colours';
  $('retryRoads').hidden=true;
}
function cleanHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

function refreshMapSize(){
  if(!map)return;
  map.invalidateSize({pan:false,debounceMoveend:true});
}
function installBaseTiles(){
  // The standard OpenStreetMap raster tiles are primary. If they fail on a
  // particular device/network, offer a user-triggered OpenTopoMap alternative.
  // Neither background service is used for the Ministry's class calculation.
  if(baseTiles)baseTiles.remove();
  failedTiles=0;loadedTiles=0;
  $('reloadMap').hidden=true;
  const layers=[
    {url:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',maxNativeZoom:19,
     attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>'},
    {url:'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',maxNativeZoom:17,
     attribution:'Map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | Map style &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)'}
  ];
  const provider=layers[tileProviderIndex];
  baseTiles=L.tileLayer(provider.url,{
    maxZoom:19,maxNativeZoom:provider.maxNativeZoom,
    attribution:provider.attribution,
    updateWhenIdle:true,keepBuffer:3
  });
  baseTiles.on('tileload',()=>{
    loadedTiles++;
    // If tiles started loading again, the optional manual retry is no longer needed.
    if(loadedTiles>=3){failedTiles=0;$('reloadMap').hidden=true;}
  });
  baseTiles.on('tileerror',()=>{
    failedTiles++;
    if(failedTiles>=2){
      $('reloadMap').hidden=false;
      $('reloadMap').textContent=tileProviderIndex===0?'↻ Try another map':'↻ Try standard map';
      console.warn('Some background map tiles failed. The Ministry road-class data remains available.');
    }
  });
  baseTiles.addTo(map);
}
function makeMap(){
  // SVG is more predictable than Canvas for this relatively small road dataset.
  // It also avoids invisible road/marker panes in some mobile and zoom conditions.
  map=L.map('map',{zoomControl:true,scrollWheelZoom:true,preferCanvas:false,zoomAnimation:false});
  map.createPane('roadHalo');map.getPane('roadHalo').style.zIndex='410';
  map.createPane('roads');map.getPane('roads').style.zIndex='415';
  map.createPane('selectedRoad');map.getPane('selectedRoad').style.zIndex='425';
  map.createPane('pins');map.getPane('pins').style.zIndex='450';
  map.setView([48.607,-123.546],12,{animate:false});
  installBaseTiles();
  // The map sits inside a flex layout. Browser zoom, responsive breakpoints and
  // mobile browser bars can resize it without a window-resize event.
  if(window.ResizeObserver){
    mapResizeObserver=new ResizeObserver(()=>refreshMapSize());
    mapResizeObserver.observe($('map'));
  }
  window.addEventListener('resize',refreshMapSize);
  window.addEventListener('orientationchange',()=>setTimeout(refreshMapSize,200));
  if(window.visualViewport)window.visualViewport.addEventListener('resize',refreshMapSize);
  requestAnimationFrame(refreshMapSize);
  setTimeout(refreshMapSize,250);
  setTimeout(refreshMapSize,1000);
}
async function loadBoundary(){
  try{
    const r=await fetch('data/area_boundary.geojson');if(!r.ok)throw new Error('No boundary');
    const fc=await r.json();
    outlineLayer=L.geoJSON(fc,{style:{color:'#2b516a',weight:2,dashArray:'7 6',opacity:.7,fill:false},interactive:false}).addTo(map);
    if(outlineLayer.getLayers().length){
      map.fitBounds(outlineLayer.getBounds(),{padding:[17,17],animate:false});
      requestAnimationFrame(refreshMapSize);
    }
  }catch(e){console.warn('Boundary unavailable',e)}
}
async function loadLocalAddresses(){
  try{const r=await fetch('data/addresses.json');if(r.ok)localAddresses=await r.json()}catch(e){console.warn('Address reference list unavailable',e)}
}
async function fetchJson(base,params,controller){
  const query=new URLSearchParams(params);
  const url=base+'/query?'+query.toString();
  const r=await fetch(url,{signal:controller?.signal,cache:'no-store'});
  if(!r.ok)throw new Error('Map service HTTP '+r.status);
  const data=await r.json();
  if(data.error)throw new Error(data.error.message||'Map service error');
  return data;
}
async function fetchRoadPages(service){
  const all=[],pageSize=800;
  for(let offset=0;offset<16000;offset+=pageSize){
    const geo=await fetchJson(service,{
      f:'geojson',where:'WINTER_CLASS_RATING IS NOT NULL',
      geometry:AREA_ENVELOPE.join(','),geometryType:'esriGeometryEnvelope',inSR:'4326',
      spatialRel:'esriSpatialRelIntersects',outFields:'OBJECTID,WINTER_CLASS_RATING,HIGHWAY_NUMBER',
      outSR:'4326',returnGeometry:'true',resultOffset:String(offset),resultRecordCount:String(pageSize),
      geometryPrecision:'6',returnM:'false',returnZ:'false'
    });
    const chunk=geo.features||[];
    all.push(...chunk);
    if(chunk.length<pageSize&&!geo.exceededTransferLimit)break;
  }
  return all;
}
function drawRoads(){
  const fc={type:'FeatureCollection',features:roadFeatures};
  if(roadsHalo)roadsHalo.remove();if(roadsLayer)roadsLayer.remove();
  roadsHalo=L.geoJSON(fc,{
    pane:'roadHalo',interactive:false,
    filter:f=>Boolean(classOf(f.properties?.WINTER_CLASS_RATING)),
    style:{color:'#ffffff',weight:8,opacity:.8,lineCap:'round',lineJoin:'round'}
  }).addTo(map);
  roadsLayer=L.geoJSON(fc,{
    pane:'roads',
    filter:f=>Boolean(classOf(f.properties?.WINTER_CLASS_RATING)),
    style:f=>({color:ROAD_CLASSES[classOf(f.properties.WINTER_CLASS_RATING)].colour,weight:5,opacity:.95,lineCap:'round',lineJoin:'round'}),
    onEachFeature:(f,layer)=>{
      const cl=classOf(f.properties?.WINTER_CLASS_RATING),meta=ROAD_CLASSES[cl];
      layer.bindTooltip('Winter Class '+cl+' · '+meta.name,{sticky:true,direction:'top'});
      layer.on('click',e=>{
        L.DomEvent.stopPropagation(e);
        showRoadDetails(f);
      });
    }
  }).addTo(map);
}
function cleanRoadFeatures(features){
  const seen=new Set();
  return features.filter(f=>{
    const klass=classOf(f?.properties?.WINTER_CLASS_RATING);
    if(!klass||!f.geometry)return false;
    const id=f.properties?.OBJECTID;
    const key=id==null?JSON.stringify(f.geometry).slice(0,150):String(id);
    if(seen.has(key))return false;
    seen.add(key);return true;
  });
}

// IndexedDB stores the previously fetched GeoJSON (not voter or address data).
// This is intentionally non-blocking: a storage error must never stop the live map.
function openRoadCache(){
  return new Promise((resolve,reject)=>{
    if(!window.indexedDB){resolve(null);return;}
    const request=window.indexedDB.open(ROAD_CACHE_DB,ROAD_CACHE_VERSION);
    request.onupgradeneeded=()=>{
      const db=request.result;
      if(!db.objectStoreNames.contains('layers'))db.createObjectStore('layers');
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error('Browser cache unavailable'));
    request.onblocked=()=>reject(new Error('Browser cache blocked'));
  });
}
async function readRoadCache(){
  let db;
  try{
    db=await openRoadCache();if(!db)return null;
    return await new Promise((resolve,reject)=>{
      const request=db.transaction('layers','readonly').objectStore('layers').get(ROAD_CACHE_KEY);
      request.onsuccess=()=>resolve(request.result||null);
      request.onerror=()=>reject(request.error||new Error('Could not read road cache'));
    });
  }catch(e){console.warn('Road cache read unavailable',e);return null;}
  finally{db?.close();}
}
async function writeRoadCache(features){
  let db;
  try{
    db=await openRoadCache();if(!db)return;
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('layers','readwrite');
      tx.objectStore('layers').put({savedAt:Date.now(),features},ROAD_CACHE_KEY);
      tx.oncomplete=()=>resolve();
      tx.onerror=()=>reject(tx.error||new Error('Could not save road cache'));
      tx.onabort=()=>reject(tx.error||new Error('Road cache transaction aborted'));
    });
  }catch(e){console.warn('Road cache write unavailable',e);}
  finally{db?.close();}
}

function applyRoadFeatures(features){
  const validated=cleanRoadFeatures(features);
  if(!validated.length)throw new Error('No classified roads were returned for this area');
  roadFeatures=validated;
  drawRoads();
  finishRoadLoadingFeedback();
  return validated;
}

async function fetchOfficialRoads(){
  let lastError;
  for(const source of BC_ROADS){
    try{
      const features=cleanRoadFeatures(await fetchRoadPages(source));
      if(!features.length)throw new Error('No classified roads were returned for this area');
      return features;
    }catch(e){lastError=e;console.warn('Road service unavailable',source,e)}
  }
  throw lastError||new Error('Could not load BC road classes');
}

async function refreshRoads(){
  if(roadRefreshPromise)return roadRefreshPromise;
  const hadRoads=roadFeatures.length>0;
  if(!hadRoads){
    resetRoadLoadingPanel();
    $('roadLoading').hidden=false;
    startRoadLoadingFeedback();
    setStatus('Loading winter road classes…');
  }else{
    setStatus('Showing saved roads · checking Ministry for updates…','loaded');
  }
  roadRefreshPromise=(async()=>{
    try{
      const fresh=await fetchOfficialRoads();
      applyRoadFeatures(fresh);
      // Persist for future visits; do not delay the visible roads for disk writes.
      void writeRoadCache(fresh);
      setStatus('Showing '+fresh.length+' official road segments · updated '+readableDate(Date.now()),'loaded');
      return roadFeatures;
    }catch(e){
      if(hadRoads||roadFeatures.length){
        setStatus('Showing saved road classes · live update unavailable','loaded');
        console.warn('Using cached official classes while the Ministry service is unavailable',e);
        return roadFeatures;
      }
      setStatus('Road classification service unavailable','error');
      showRoadLoadError('The official Ministry layer could not be loaded.');
      throw e;
    }
  })().finally(()=>{roadRefreshPromise=null;});
  return roadRefreshPromise;
}

async function loadRoads(){
  startRoadLoadingFeedback();
  const cached=await readRoadCache();
  if(cached&&Array.isArray(cached.features)&&cached.features.length){
    try{
      const saved=applyRoadFeatures(cached.features);
      const age=Date.now()-Number(cached.savedAt||0);
      setStatus('Showing '+saved.length+' saved road segments · checked '+readableDate(cached.savedAt),'loaded');
      // Return immediately. A stale layer refreshes independently in the background.
      if(!Number.isFinite(age)||age<0||age>=ROAD_REFRESH_AFTER_MS){
        void refreshRoads().catch(()=>{});
      }
      return roadFeatures;
    }catch(e){console.warn('Cached road data invalid; loading live',e);}
  }
  return refreshRoads();
}
function addressQueryFromText(value){
  const q=normalizeText(value).replace(/\s+(mill bay|malahat|bc|british columbia|canada)$/g,'').trim();
  const m=q.match(/^(\d+)([a-z]?)\s+(.+)$/);
  if(m){
    const n=Number(m[1]);
    let street=m[3].replace(/\b(hwy|highway|rd|road|st|street|ave|avenue|dr|drive|terr|terrace|cres|crescent|pl|place|lane|ln|way|blvd|boulevard|ct|court)\b$/i,'').trim();
    const parts=street.split(' ').filter(Boolean);
    if(parts.length>2)street=parts.slice(0,3).join(' ');
    if(street)return `STREET_NUMBER = ${n} AND LOWER(STREET_NAME) LIKE '%${sqlQuote(street)}%'`;
  }
  return `LOWER(FULL_ADDRESS) LIKE '%${sqlQuote(q)}%'`;
}
async function queryCVRDAddress(query,ctrl){
  const geo=await fetchJson(CVRD_ADDRESSES,{
    f:'geojson',where:addressQueryFromText(query),
    outFields:'OBJECTID,FULL_ADDRESS,STREET_NUMBER,STREET_NUMBER_SUFFIX,STREET_NAME,STREET_TYPE,LOCALITY,UNIT_NUMBER,UNIT_TYPE',
    returnGeometry:'true',outSR:'4326',resultRecordCount:'45'
  },ctrl);
  return (geo.features||[])
    .filter(f=>f.geometry?.type==='Point' &&
      f.geometry.coordinates[0]>=AREA_ENVELOPE[0] && f.geometry.coordinates[0]<=AREA_ENVELOPE[2] &&
      f.geometry.coordinates[1]>=AREA_ENVELOPE[1] && f.geometry.coordinates[1]<=AREA_ENVELOPE[3])
    .map(f=>({
      label:f.properties.FULL_ADDRESS||`${f.properties.STREET_NUMBER||''} ${f.properties.STREET_NAME||''} ${f.properties.STREET_TYPE||''}`,
      point:[f.geometry.coordinates[1],f.geometry.coordinates[0]],source:'CVRD',
      address:f.properties
    }));
}
function searchLocal(query){
  const q=normalizedAddress(query),terms=q.split(' ').filter(Boolean);
  if(!q)return [];
  return localAddresses.filter(a=>{
    const hay=normalizedAddress(a.label);
    return terms.every(t=>hay.includes(t));
  }).map(a=>({label:a.label,source:'address',number:a.n,street:a.s,stype:a.t}));
}
function rankCandidate(candidate,q){
  const t=normalizedAddress(candidate.label),target=normalizedAddress(q);
  let score=0;
  if(t===target)score+=100;
  if(t.startsWith(target))score+=55;
  if(t.includes(target))score+=25;
  if(candidate.point)score+=7;
  if(candidate.source==='CVRD')score+=4;
  return score;
}
function mergeCandidates(remote,local,q){
  const merged=[...remote,...local].sort((a,b)=>rankCandidate(b,q)-rankCandidate(a,q)||a.label.localeCompare(b.label));
  const seen=new Set(),items=[];
  for(const candidate of merged){
    const id=normalizedAddress(candidate.label).replace(/\s+(mill bay|malahat|bc|british columbia|canada).*/,'');
    if(seen.has(id))continue;
    seen.add(id);items.push(candidate);
    if(items.length>=8)break;
  }
  return items;
}
function renderSuggestions(items,query,loading=false){
  addressSuggestions=items;
  const list=$('suggestions');
  list.replaceChildren();
  if(!query||query.length<3){hideSuggestions();return;}
  if(!items.length){
    const d=document.createElement('div');d.className='empty-results';
    d.textContent=loading?'Searching CVRD addresses…':'No matching addresses yet. Try the street number and name.';
    list.appendChild(d);
  }else{
    items.forEach((item,i)=>{
      const b=document.createElement('button');b.className='suggestion';b.type='button';b.setAttribute('role','option');
      const name=document.createElement('span');name.textContent=item.label;
      const hint=document.createElement('small');hint.textContent=item.point?'View location':'Find location';
      b.append(name,hint);b.addEventListener('click',()=>selectAddress(item));list.appendChild(b);
    });
  }
  list.hidden=false;$('addressSearch').setAttribute('aria-expanded','true');
}
function hideSuggestions(){$('suggestions').hidden=true;$('addressSearch').setAttribute('aria-expanded','false');}
async function searchSuggestions(q,gen){
  const local=searchLocal(q).slice(0,20);
  renderSuggestions(mergeCandidates([],local,q),q,!local.length);
  if(searchController)searchController.abort();
  searchController=new AbortController();
  try{
    const remote=await queryCVRDAddress(q,searchController);
    if(gen!==searchGeneration||$('addressSearch').value.trim()!==q)return;
    lastRemoteResults=remote;
    renderSuggestions(mergeCandidates(remote,local,q),q);
  }catch(e){if(e.name!=='AbortError')console.warn('Address lookup unavailable; using local address labels',e)}
}
async function submitSearch(){
  const q=$('addressSearch').value.trim();if(!q)return;
  hideSuggestions();
  const current=addressSuggestions.find(x=>normalizedAddress(x.label)===normalizedAddress(q)) ||
    addressSuggestions.find(x=>normalizedAddress(x.label).startsWith(normalizedAddress(q)));
  if(current){await selectAddress(current);return;}
  try{
    const remote=await queryCVRDAddress(q);
    if(remote.length){await selectAddress(remote[0]);return;}
  }catch(e){console.warn('CVRD search request failed',e)}
  const local=searchLocal(q);
  if(local.length){await selectAddress(local[0]);return;}
  showMessage('Address not found','Try a street number and name, such as 841 Trans Canada Hwy.');
}
function findMatchingAddress(candidates,local){
  const wantNo=parseInt(local.number,10),wantStreet=normalizeText(local.street),wantType=normalizeText(local.stype);
  const sorted=[...candidates].sort((a,b)=>{
    const p=x=>{
      const d=x.address||{};
      let score=0;
      if(Number(d.STREET_NUMBER)===wantNo)score+=50;
      if(normalizeText(d.STREET_NAME)===wantStreet)score+=40;
      if(normalizeText(d.STREET_TYPE)===wantType)score+=10;
      return score;
    };
    return p(b)-p(a);
  });
  return sorted[0]||null;
}
async function locateLocalAddress(local){
  const q=`${local.number} ${local.street} ${local.stype}`;
  try{
    const options=await queryCVRDAddress(q);
    return findMatchingAddress(options,local);
  }catch(e){console.warn('Could not locate saved address',e);return null;}
}
function linesForGeometry(geometry){
  if(!geometry)return [];
  if(geometry.type==='LineString')return [geometry.coordinates];
  if(geometry.type==='MultiLineString')return geometry.coordinates;
  return [];
}
function segmentPointDistanceMeters(lat,lng,coords){
  const metersLat=111195,metersLng=111195*Math.cos(lat*Math.PI/180);
  let shortest=Infinity,closest=null;
  for(const line of linesForGeometry(coords)){
    for(let i=0;i<line.length-1;i++){
      const a=line[i],b=line[i+1];
      const ax=(a[0]-lng)*metersLng,ay=(a[1]-lat)*metersLat;
      const bx=(b[0]-lng)*metersLng,by=(b[1]-lat)*metersLat;
      const vx=bx-ax,vy=by-ay,den=vx*vx+vy*vy;
      const t=den?Math.max(0,Math.min(1,-(ax*vx+ay*vy)/den)):0;
      const x=ax+t*vx,y=ay+t*vy,d=Math.hypot(x,y);
      if(d<shortest){shortest=d;closest=[lat+y/metersLat,lng+x/metersLng];}
    }
  }
  return {distance:shortest,point:closest};
}
function nearestClassifiedRoad(point){
  const [lat,lng]=point;
  let best=null;
  for(const f of roadFeatures){
    const result=segmentPointDistanceMeters(lat,lng,f.geometry);
    if(!best||result.distance<best.distance)best={...result,feature:f,klass:classOf(f.properties.WINTER_CLASS_RATING)};
  }
  return best;
}
function setMapMarker(point){
  if(addressPin)addressPin.remove();
  addressPin=L.circleMarker(point,{pane:'pins',radius:8,weight:3,color:'#ffffff',fillColor:'#183244',fillOpacity:1}).addTo(map);
}
function setRoadDot(point,colour){
  if(closeRoadDot)closeRoadDot.remove();
  if(point)closeRoadDot=L.circleMarker(point,{pane:'pins',radius:5,weight:2,color:'#fff',fillColor:colour,fillOpacity:1}).addTo(map);
}
function showClassResult(heading,klass,message,footnote){
  $('resultHeading').textContent=heading;
  const meta=ROAD_CLASSES[klass];
  $('resultClass').textContent=klass;$('resultClass').style.background=meta.colour;
  $('resultClass').style.color='#fff';$('resultClass').style.border='none';
  $('resultClassTitle').textContent='Winter Class '+klass;
  $('resultClassDesc').textContent=meta.name;
  $('resultClassRow').hidden=false;
  $('resultMessage').textContent=message;
  $('resultFootnote').textContent=footnote;
  $('resultCard').hidden=false;
}
function showMessage(heading,message,footnote=''){
  $('resultHeading').textContent=heading;
  $('resultClassRow').hidden=true;
  $('resultMessage').textContent=message;
  $('resultFootnote').textContent=footnote;
  $('resultCard').hidden=false;
}
function showUnclassifiedResult(heading,message,footnote=''){
  $('resultHeading').textContent=heading;
  $('resultClass').textContent='?';
  $('resultClass').style.background='#f6f8fa';
  $('resultClass').style.color='#435565';
  $('resultClass').style.border='2px solid #aebbc7';
  $('resultClassTitle').textContent='Unclassified / No data';
  $('resultClassDesc').textContent='No reliable winter class is available for this address.';
  $('resultClassRow').hidden=false;
  $('resultMessage').textContent=message;
  $('resultFootnote').textContent=footnote;
  $('resultCard').hidden=false;
}
function highlightRoad(feature){
  if(selectedRoadLayer)selectedRoadLayer.remove();
  if(!feature)return;
  const klass=classOf(feature.properties?.WINTER_CLASS_RATING);
  if(!klass)return;
  selectedRoadLayer=L.geoJSON(feature,{
    pane:'selectedRoad',interactive:false,
    style:{color:ROAD_CLASSES[klass].colour,weight:8,opacity:1,lineCap:'round',lineJoin:'round'}
  }).addTo(map);
}
function showRoadDetails(feature){
  const klass=classOf(feature.properties.WINTER_CLASS_RATING);
  if(!klass)return;
  if(closeRoadDot)closeRoadDot.remove();
  highlightRoad(feature);
  showClassResult('Selected road segment',klass,ROAD_CLASSES[klass].description,
    'This is the official classification of the road segment you tapped. It does not indicate when a plow last visited.');
}
async function selectAddress(candidate){
  hideSuggestions();$('addressSearch').value=candidate.label;
  $('addressSearch').blur();
  showMessage(candidate.label,'Finding this address and the nearest classified road…');
  let located=candidate;
  if(!candidate.point)located=await locateLocalAddress(candidate);
  if(!located?.point){
    showMessage(candidate.label,'This address is in the reference list, but the CVRD live map could not locate it. Please try the address again or tap its road on the map.');
    return;
  }
  selectedAddress=located;
  setMapMarker(located.point);
  // Avoid partially drawn tile grids during animated zooms and pans.
  map.stop();
  map.setView(located.point,16,{animate:false});
  requestAnimationFrame(refreshMapSize);
  try{await roadsPending;}catch{
    showMessage(located.label,'Address found, but the official BC road-class data is temporarily unavailable. Please try again later.');
    return;
  }
  const nearest=nearestClassifiedRoad(located.point);
  if(!nearest||!nearest.klass){
    showUnclassifiedResult(located.label,'No Ministry-classified road was found near this address. The road may be private, outside the Ministry dataset, or not classified.','An uncoloured road is not automatically Class F.');
    return;
  }
  setRoadDot(nearest.point,ROAD_CLASSES[nearest.klass].colour);
  highlightRoad(nearest.feature);
  const metres=Math.round(nearest.distance);
  if(metres>250){
    showUnclassifiedResult(located.label,`The nearest Ministry-classified road is about ${metres} m away (Class ${nearest.klass}), too far to assign its class to this address.`,
      'Uncoloured roads show no winter class in this dataset, not necessarily no winter maintenance. Tap a coloured road to inspect its mapped class.');
    return;
  }
  const caution=metres>90?'This address point is some distance from the mapped road, so confirm the coloured segment serving your driveway.':'This is the nearest Ministry-classified road to the mapped address point.';
  showClassResult(located.label,nearest.klass,ROAD_CLASSES[nearest.klass].description,
    `Nearest classified road: about ${metres} m from the address point. ${caution} White/uncoloured roads are Unclassified / No data, not Class F. This does not verify the class of your access road.`);
  $('resultClassTitle').textContent='Nearest Class '+nearest.klass+' road';
}

async function start(){
  if(!window.L){setStatus('Map library unavailable. Check your internet connection.','error');return;}
  makeMap();
  loadBoundary();
  loadLocalAddresses();
  roadsPending=loadRoads();roadsPending.catch(()=>{});
  $('retryRoads').addEventListener('click',()=>{
    $('roadLoading').hidden=false;
    resetRoadLoadingPanel();
    roadsPending=refreshRoads();
    roadsPending.catch(()=>{});
  });
  $('addressSearch').addEventListener('input',e=>{
    clearTimeout(searchTimer);
    const q=e.target.value.trim();
    searchGeneration++;
    if(q.length<3){hideSuggestions();addressSuggestions=[];return;}
    const current=searchGeneration;
    searchTimer=setTimeout(()=>searchSuggestions(q,current),260);
  });
  $('searchForm').addEventListener('submit',e=>{e.preventDefault();submitSearch();});
  $('closeResult').addEventListener('click',()=>{$('resultCard').hidden=true;});
  $('reloadMap').addEventListener('click',()=>{
    // Switch the background tile provider when one is unavailable. The
    // official road classifications and highlighted segment are unchanged.
    tileProviderIndex=tileProviderIndex===0?1:0;
    installBaseTiles();
    refreshMapSize();
    setTimeout(refreshMapSize,350);
  });
  $('addressSearch').addEventListener('keydown',e=>{if(e.key==='Escape')hideSuggestions();});
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('.search-section'))hideSuggestions();});
}
document.addEventListener('DOMContentLoaded',start);
