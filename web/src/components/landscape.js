let n=0
function art(i,wide=false){
const [dark,mid,light,sun,land]=[['#302a66','#d05570','#ffb274','#fff2b9','#201b38'],['#163857','#418e97','#ffc79e','#ffefd0','#102c44'],['#101c43','#483e87','#ed82a0','#ffeaca','#171831'],['#18383d','#568478','#e3ce8d','#fff3d0','#172e33'],['#101536','#3a346e','#c8afe5','#c9bdf5','#141326'],['#133763','#499fb0','#ffdfb4','#fff9dd','#11223e'],['#522132','#ca6943','#ffc85a','#ffefd2','#371b29'],['#1d264b','#47608b','#99cfd0','#eeeecc','#121934']][i]
let seed=41+i*11,r=()=> (seed=seed*16807%2147483647)/2147483647,idx='s'+n++,x=wide?750:[618,635,390,464,560,454,650,340][i],y=i===4?186:236
let shapes='<defs><linearGradient id="'+idx+'" x2="0" y2="1"><stop stop-color="'+dark+'"/><stop offset=".44" stop-color="'+mid+'"/><stop offset=".76" stop-color="'+light+'"/><stop offset="1" stop-color="'+mid+'"/></linearGradient></defs><rect width="1000" height="560" fill="url(#'+idx+')"/>'
function path(d,c=land,a=1){shapes+='<path fill="'+c+'" opacity="'+a+'" d="'+d+'"/>'}
function rect(x,y,w,h,c,a=1){shapes+='<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+c+'" opacity="'+a+'"/>'}
function disc(x,y,R,c,a){shapes+='<circle cx="'+x+'" cy="'+y+'" r="'+R+'" fill="'+c+'" opacity="'+a+'"/>'}
for(let j=0;j<105;j++)disc(r()*1000,r()*230,r()*1.6,'white',r()*.8)
for(let j=0;j<8;j++)disc(x,y,78+j*13,sun,.035)
disc(x,y,i===4?140:75,sun,1)
if(i===4){disc(x-34,y-6,132,mid,1);path('M257 326Q570 232 862 37Q660 216 257 326',sun,.85)}
for(let j=0;j<23;j++)rect(r()*1000,160+r()*135,30+r()*214,1+r()*3,light,r()*.37)
function hills(base,k,c,a,scale=1){let d='M0 560',h=0;for(let x=0;x<=1000;x+=5){h=h*.89+r()*16-8;d+=' L'+x+' '+(base+scale*(42*Math.sin(x/80+k)+h+27*Math.sin(x/36+k)))}path(d+'V560Z',c,a)}
hills(325,i,land,.21);hills(364,i+1,land,.42)
if(i===0||i===6){
 hills(420,7,land,.63)
 rect(0,329,1000,11,land)
 for(let k=0;k<11;k++){let a=k*96;path('M'+a+' 338h96v106q-3-90-48-90t-48 90z');rect(a-5,337,10,195,land)}
 for(let k=0;k<5;k++){let a=395+86*k;path('M'+a+' 326v-25h81l5 25z');for(let j=0;j<7;j++)rect(a+6+j*11,307,7,10,r()<.2?mid:sun,.92)}
 path('M824 326v-25h26q15 1 28 25z');rect(842,306,14,8,sun);disc(875,318,4,sun,1)
 for(let a=60;a<1000;a+=135){rect(a,263,3,67,land);path('M'+a+' 265q68 22 135 0q-64 27-135 0z')}
 hills(502,10,land,1)
}else if(i===1||i===5){
 rect(0,362,1000,200,mid);for(let j=0;j<370;j++)rect(r()*1000,363+r()*197,r()*125,1+r()*3,j%3?land:light,r()*.55)
 for(let j=0;j<96;j++)rect(x-85+r()*140,363+r()*196,r()*92,2,sun,r()*.78)
 path('M0 414L260 344 370 353 505 426 0 528Z')
 path('M285 358l14-152h28l13 152z','#fff2ca');rect(291,224,43,25,land);rect(292,193,40,16,land);rect(294,169,36,26,sun);path('M284 170l27-23 29 23z');path('M323 173l370-83v119l-370-22z',sun,.2)
}else if(i===2){
 for(let j=0;j<33;j++){let b=j*32,h=r()*205+50;rect(b,488-h,40,h+80,land);for(let k=0;k<h/15;k++)for(let a=0;a<3;a++)if(r()>.63)rect(b+4+a*10,497-h+14*k,5,6,r()<.5?light:mid,.85)}
 path('M0 445h1000v7H0zM0 484h1000v5H0z');for(let j=0;j<1000;j+=104)rect(j,445,8,115,land)
}else{
 hills(396,15+i,land,.74,1.4);hills(478,i,land,1)
 for(let j=0;j<90;j++){let a=r()*1000,h=r()*100+Math.abs(a-500)*.34;path('M'+a+' 560l'+h/6+' -'+h+'l'+h/6+' '+h+'z')}
}
const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 560" width="1000" height="560">'+shapes+'</svg>'
return 'data:image/svg+xml,'+encodeURIComponent(svg)
}
const themes=new Map()
export default function landscape(id=0,wide=false){
  const i=id%8
  const key=i+(wide?8:0)
  if(!themes.has(key))themes.set(key,art(i,wide))
  return themes.get(key)
}
