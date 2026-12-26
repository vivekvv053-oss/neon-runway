(() => {
  "use strict";

  const canvas = document.querySelector("#game-canvas");
  const gl = canvas.getContext("webgl", { antialias: true, alpha: false });
  const startScreen = document.querySelector("#start-screen");
  const shopScreen = document.querySelector("#shop-screen");
  const pauseScreen = document.querySelector("#pause-screen");
  const hud = document.querySelector("#hud");
  const mobileControls = document.querySelector("#mobile-controls");
  const coinCount = document.querySelector("#coin-count");
  const walletCount = document.querySelector("#wallet-count");
  const scoreDisplay = document.querySelector("#score");
  const toast = document.querySelector("#toast");
  const shopGrid = document.querySelector("#shop-grid");
  const shopTitle = document.querySelector("#shop-title");
  const shopCaption = document.querySelector("#shop-caption");
  const STORAGE_KEY = "neon-runway-profile-v2";

  const runners = [
    { id: "nova", name: "Nova", role: "Street artist", price: 0, color: "#ff806a", accent: "#ffd1a3" },
    { id: "kiko", name: "Kiko", role: "Sky surfer", price: 80, color: "#66e6ed", accent: "#bcffdc" },
    { id: "bolt", name: "Bolt", role: "Beat chaser", price: 160, color: "#bd91ff", accent: "#ffe270" },
    { id: "echo", name: "Echo", role: "Night courier", price: 250, color: "#ffce68", accent: "#ff91b5" }
  ];
  const worlds = [
    { id: "afterglow", name: "Afterglow City", detail: "The original midnight boulevard", price: 0, sky: "#142d3d", road: "#263e49", city: "#29434e", accent: "#70e4d9", ground: "#203a3d" },
    { id: "aurora", name: "Aurora Heights", detail: "Cool nights under the lights", price: 120, sky: "#132641", road: "#23354b", city: "#253a58", accent: "#8dffce", ground: "#1b3440" },
    { id: "sandstorm", name: "Copper Dunes", detail: "Warm winds, endless miles", price: 190, sky: "#593e47", road: "#473b3b", city: "#594247", accent: "#ffc77d", ground: "#3a3337" },
    { id: "moonbase", name: "Moonbase 09", detail: "A neon sprint on the far side", price: 280, sky: "#171d36", road: "#25283e", city: "#292e4b", accent: "#87bbff", ground: "#20263a" }
  ];
  const defaults = {
    coins: 0,
    best: 0,
    runner: "nova",
    world: "afterglow",
    ownedRunners: ["nova"],
    ownedWorlds: ["afterglow"],
    demoMember: false
  };
  let profile = loadProfile();
  let tab = "runners";
  let width = 1, height = 1, pixelRatio = 1;
  let program, meshes = {}, rendererReady = false;
  let viewProjection, cameraPosition = [0, 4.6, 10.5];
  let running = false, paused = false, gameOver = false;
  let lane = 1, jumpTimer = 0, slideTimer = 0;
  let distance = 0, runCoins = 0, speed = 14, spawnTimer = 0;
  let worldOffset = 0, lastTime = 0, toastTimer = 0;
  let entities = [];

  function loadProfile() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!saved || typeof saved !== "object") return { ...defaults, ownedRunners: [...defaults.ownedRunners], ownedWorlds: [...defaults.ownedWorlds] };
      const result = { ...defaults, ...saved };
      result.coins = Number.isFinite(result.coins) ? Math.max(0, Math.floor(result.coins)) : 0;
      result.best = Number.isFinite(result.best) ? Math.max(0, Math.floor(result.best)) : 0;
      result.ownedRunners = Array.isArray(result.ownedRunners) ? result.ownedRunners.filter(id => runners.some(item => item.id === id)) : ["nova"];
      result.ownedWorlds = Array.isArray(result.ownedWorlds) ? result.ownedWorlds.filter(id => worlds.some(item => item.id === id)) : ["afterglow"];
      if (!result.ownedRunners.includes("nova")) result.ownedRunners.unshift("nova");
      if (!result.ownedWorlds.includes("afterglow")) result.ownedWorlds.unshift("afterglow");
      if (!result.ownedRunners.includes(result.runner)) result.runner = "nova";
      if (!result.ownedWorlds.includes(result.world)) result.world = "afterglow";
      result.demoMember = Boolean(result.demoMember);
      return result;
    } catch (error) {
      console.error("Could not load saved game progress.", error);
      return { ...defaults, ownedRunners: [...defaults.ownedRunners], ownedWorlds: [...defaults.ownedWorlds] };
    }
  }
  function saveProfile() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    } catch (error) {
      console.error("Could not save game progress.", error);
      showToast("PROGRESS COULD NOT BE SAVED");
    }
    updateProfileUI();
  }
  function updateProfileUI() {
    walletCount.textContent = String(profile.coins);
    document.querySelector("#best-score").textContent = `${profile.best} m`;
    const current = runners.find(item => item.id === profile.runner);
    document.querySelector("#runner-label").textContent = current.name.toUpperCase();
  }

  const vertexSource = `
    attribute vec3 aPosition;
    attribute vec3 aNormal;
    uniform mat4 uMvp;
    uniform mat4 uModel;
    varying vec3 vNormal;
    varying vec3 vWorld;
    void main() {
      vec4 world = uModel * vec4(aPosition, 1.0);
      vWorld = world.xyz;
      vNormal = normalize(mat3(uModel) * aNormal);
      gl_Position = uMvp * vec4(aPosition, 1.0);
    }`;
  const fragmentSource = `
    precision mediump float;
    uniform vec3 uColor;
    uniform vec3 uFog;
    uniform vec3 uCamera;
    varying vec3 vNormal;
    varying vec3 vWorld;
    void main() {
      vec3 normal = normalize(vNormal);
      vec3 lightDir = normalize(vec3(-0.45, 0.82, 0.58));
      float light = 0.48 + max(dot(normal, lightDir), 0.0) * 0.55;
      float rim = pow(1.0 - max(dot(normal, normalize(uCamera - vWorld)), 0.0), 3.0) * 0.12;
      vec3 color = uColor * light + rim;
      float fog = smoothstep(25.0, 92.0, length(uCamera - vWorld));
      gl_FragColor = vec4(mix(color, uFog, fog), 1.0);
    }`;

  function compileShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(message || "WebGL shader compilation failed.");
    }
    return shader;
  }
  function initRenderer() {
    if (!gl) throw new Error("This browser does not support WebGL.");
    const vertex = compileShader(gl.VERTEX_SHADER, vertexSource);
    const fragment = compileShader(gl.FRAGMENT_SHADER, fragmentSource);
    program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "WebGL program linking failed.");
    gl.useProgram(program);
    program.aPosition = gl.getAttribLocation(program, "aPosition");
    program.aNormal = gl.getAttribLocation(program, "aNormal");
    program.uMvp = gl.getUniformLocation(program, "uMvp");
    program.uModel = gl.getUniformLocation(program, "uModel");
    program.uColor = gl.getUniformLocation(program, "uColor");
    program.uFog = gl.getUniformLocation(program, "uFog");
    program.uCamera = gl.getUniformLocation(program, "uCamera");
    meshes.box = createBoxMesh();
    meshes.sphere = createSphereMesh();
    meshes.coin = createCylinderMesh();
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
  }
  function uploadMesh(vertices) {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
    return { buffer, count: vertices.length / 6 };
  }
  function addTriangle(out, a, b, c, normal) {
    if (!normal) {
      const ab=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],ac=[c[0]-a[0],c[1]-a[1],c[2]-a[2]];
      normal=normalize(cross(ab,ac));
    }
    for (const point of [a, b, c]) out.push(point[0], point[1], point[2], normal[0], normal[1], normal[2]);
  }
  function addSmoothTriangle(out,a,b,c) {
    for(const point of [a,b,c]) out.push(point[0],point[1],point[2],point[3],point[4],point[5]);
  }
  function addQuad(out, a, b, c, d, normal) {
    addTriangle(out, a, b, c, normal);
    addTriangle(out, a, c, d, normal);
  }
  function createBoxMesh() {
    const v = [];
    const faces = [
      [[-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5],[0,0,1]],
      [[.5,-.5,-.5],[-.5,-.5,-.5],[-.5,.5,-.5],[.5,.5,-.5],[0,0,-1]],
      [[-.5,.5,.5],[.5,.5,.5],[.5,.5,-.5],[-.5,.5,-.5],[0,1,0]],
      [[-.5,-.5,-.5],[.5,-.5,-.5],[.5,-.5,.5],[-.5,-.5,.5],[0,-1,0]],
      [[.5,-.5,.5],[.5,-.5,-.5],[.5,.5,-.5],[.5,.5,.5],[1,0,0]],
      [[-.5,-.5,-.5],[-.5,-.5,.5],[-.5,.5,.5],[-.5,.5,-.5],[-1,0,0]]
    ];
    for (const face of faces) addQuad(v, face[0], face[1], face[2], face[3], face[4]);
    return uploadMesh(v);
  }
  function createSphereMesh() {
    const v = [], rows = 12, columns = 18;
    const point = (row, column) => {
      const phi = Math.PI * row / rows, theta = Math.PI * 2 * column / columns;
      const p = [Math.sin(phi)*Math.cos(theta), Math.cos(phi), Math.sin(phi)*Math.sin(theta)];
      return [...p, ...p];
    };
    for (let row=0;row<rows;row++) for(let col=0;col<columns;col++) {
      const a=point(row,col),b=point(row+1,col),c=point(row+1,col+1),d=point(row,col+1);
      addSmoothTriangle(v,a,b,c);addSmoothTriangle(v,a,c,d);
    }
    return uploadMesh(v);
  }
  function createCylinderMesh() {
    const v=[], segments=24;
    for(let i=0;i<segments;i++) {
      const a=i/segments*Math.PI*2,b=(i+1)/segments*Math.PI*2;
      const p1=[Math.cos(a)*.5,-.5,Math.sin(a)*.5],p2=[Math.cos(b)*.5,-.5,Math.sin(b)*.5];
      const p3=[Math.cos(b)*.5,.5,Math.sin(b)*.5],p4=[Math.cos(a)*.5,.5,Math.sin(a)*.5];
      addQuad(v,p1,p2,p3,p4);
      addTriangle(v,[0,.5,0],p4,p3,[0,1,0]);
      addTriangle(v,[0,-.5,0],p2,p1,[0,-1,0]);
    }
    return uploadMesh(v);
  }

  const identity = () => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  function multiply(a,b) {
    const out=new Float32Array(16);
    for(let col=0;col<4;col++) for(let row=0;row<4;row++) {
      out[col*4+row]=a[row]*b[col*4]+a[4+row]*b[col*4+1]+a[8+row]*b[col*4+2]+a[12+row]*b[col*4+3];
    }
    return out;
  }
  function translate(x,y,z) { const m=identity();m[12]=x;m[13]=y;m[14]=z;return m; }
  function scaleMatrix(x,y,z) { const m=identity();m[0]=x;m[5]=y;m[10]=z;return m; }
  function rotateY(a) { const c=Math.cos(a),s=Math.sin(a);return new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]); }
  function rotateX(a) { const c=Math.cos(a),s=Math.sin(a);return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]); }
  function rotateZ(a) { const c=Math.cos(a),s=Math.sin(a);return new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]); }
  function perspective(fov, aspect, near, far) {
    const f=1/Math.tan(fov/2),nf=1/(near-far);
    return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
  }
  function normalize(v) { const n=Math.hypot(v[0],v[1],v[2])||1;return [v[0]/n,v[1]/n,v[2]/n]; }
  function cross(a,b) { return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]; }
  function lookAt(eye, target, up) {
    const z=normalize([eye[0]-target[0],eye[1]-target[1],eye[2]-target[2]]);
    const x=normalize(cross(up,z)),y=cross(z,x);
    return new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,
      -x[0]*eye[0]-x[1]*eye[1]-x[2]*eye[2],-y[0]*eye[0]-y[1]*eye[1]-y[2]*eye[2],-z[0]*eye[0]-z[1]*eye[1]-z[2]*eye[2],1]);
  }
  function hexColor(hex) {
    return [parseInt(hex.slice(1,3),16)/255,parseInt(hex.slice(3,5),16)/255,parseInt(hex.slice(5,7),16)/255];
  }
  function draw(mesh, x,y,z, sx,sy,sz, color, options={}) {
    const model=multiply(multiply(multiply(multiply(translate(x,y,z),rotateY(options.ry||0)),rotateZ(options.rz||0)),rotateX(options.rx||0)),scaleMatrix(sx,sy,sz));
    gl.bindBuffer(gl.ARRAY_BUFFER,mesh.buffer);
    gl.enableVertexAttribArray(program.aPosition);
    gl.enableVertexAttribArray(program.aNormal);
    gl.vertexAttribPointer(program.aPosition,3,gl.FLOAT,false,24,0);
    gl.vertexAttribPointer(program.aNormal,3,gl.FLOAT,false,24,12);
    gl.uniformMatrix4fv(program.uModel,false,model);
    gl.uniformMatrix4fv(program.uMvp,false,multiply(viewProjection,model));
    gl.uniform3fv(program.uColor,hexColor(color));
    gl.drawArrays(gl.TRIANGLES,0,mesh.count);
  }
  function box(x,y,z,sx,sy,sz,color,options) { draw(meshes.box,x,y,z,sx,sy,sz,color,options); }
  function ball(x,y,z,sx,sy,sz,color,options) { draw(meshes.sphere,x,y,z,sx,sy,sz,color,options); }

  function resize() {
    const rect=canvas.getBoundingClientRect();
    width=Math.max(1,rect.width);height=Math.max(1,rect.height);
    pixelRatio=Math.min(window.devicePixelRatio||1,1.75);
    canvas.width=Math.round(width*pixelRatio);canvas.height=Math.round(height*pixelRatio);
    if(gl) gl.viewport(0,0,canvas.width,canvas.height);
  }
  window.addEventListener("resize",resize);
  if ("ResizeObserver" in window) new ResizeObserver(resize).observe(canvas);

  function drawCity(theme,time) {
    const offset=worldOffset%7;
    for(let i=0;i<15;i++) {
      const z=-5-i*7+offset;
      for(let side of [-1,1]) {
        const seed=(i*17+(side===1?9:0))%13;
        const h=4+(seed%6)*1.15,w=2.8+(seed%3)*.65,x=side*(6.7+w/2);
        box(x,h/2,z,w,h,4.6,theme.city);
        const front=x-side*w*.18;
        for(let row=0;row<Math.min(4,Math.floor(h/2.3));row++) {
          const wy=1.2+row*1.7;
          box(front,wy,z+2.32,.1,.42,.07,theme.accent);
          if(seed%2) box(front+side*.62,wy,z+2.32,.1,.42,.07,theme.accent);
        }
      }
    }
    for(let i=0;i<9;i++) {
      const z=-3-i*11+(worldOffset%11);
      for(const side of [-1,1]) {
        const x=side*5.1;
        box(x,1.5,z,.1,3,.1,"#273b43");
        box(x,3,z,.62,.14,.32,theme.accent,{ry:Math.sin(time*2+i)*.1});
      }
    }
  }
  function drawRunner(time) {
    const outfit=runners.find(item=>item.id===profile.runner);
    const center=[-2,0,2][lane];
    const bob=running&&!paused?Math.abs(Math.sin(time*11))*.07:Math.sin(time*1.3)*.025;
    const hop=jumpTimer>0?Math.sin((1-jumpTimer/.72)*Math.PI)*1.55:0;
    const base=hop+bob;
    const stride=running&&!paused?Math.sin(time*14)*.28:0;
    const x=center, z=1.35;
    if(slideTimer>0) {
      box(x,base+.48,z,.85,.7,.68,outfit.color,{rz:-.1});
      ball(x+.53,base+.67,z,.42,.42,.42,"#efc39f");
      box(x-.27,base+.12,z,.6,.18,.5,"#182631");
      box(x+.35,base+.12,z,.6,.18,.5,"#182631");
    } else {
      box(x,base+.96,z,.75,.92,.48,outfit.color);
      box(x,base+1.53,z,.82,.17,.52,outfit.accent);
      ball(x,base+1.85,z,.48,.49,.46,"#efc39f");
      ball(x,base+2.02,z-.02,.49,.28,.48,outfit.color);
      ball(x+.13,base+1.87,z+.4,.035,.045,.025,"#27343a");
      box(x-.49,base+.87+stride*.15,z,.2,.72,.22,"#efc39f",{rz:-.15+stride*.1});
      box(x+.49,base+.87-stride*.15,z,.2,.72,.22,"#efc39f",{rz:.15-stride*.1});
      box(x-.22,base+.32+stride,z,.27,.68,.3,"#27313b",{rx:stride*.18});
      box(x+.22,base+.32-stride,z,.27,.68,.3,"#27313b",{rx:-stride*.18});
      box(x-.24,base+.06+stride,z+.08,.42,.18,.48,"#17232d");
      box(x+.24,base+.06-stride,z+.08,.42,.18,.48,"#17232d");
    }
  }
  function drawObstacle(entity) {
    const x=[-2,0,2][entity.lane],z=entity.z;
    if(entity.type==="gate") {
      box(x- .77,.95,z,.17,1.9,.4,"#347c7d");
      box(x+ .77,.95,z,.17,1.9,.4,"#347c7d");
      box(x,1.82,z,1.75,.32,.52,"#79d9ca");
      box(x,1.58,z,.68,.12,.54,"#f4c76e");
    } else {
      box(x,.54,z,1.52,1.08,.72,entity.type==="barrier"?"#df705f":"#447d81");
      box(x,.87,z+.37,1.2,.16,.05,entity.type==="barrier"?"#ffd18b":"#a8f3dd");
      box(x,.14,z,1.72,.16,.83,"#263840");
    }
  }
  function drawCoin(entity,time) {
    const x=[-2,0,2][entity.lane];
    draw(meshes.coin,x,1.28+Math.sin(time*5+entity.phase)*.1,entity.z,.65,.65,.15,"#ffd85a",{rx:Math.PI/2,ry:time*2.2+entity.phase});
  }
  function render(time) {
    const theme=worlds.find(item=>item.id===profile.world);
    gl.clearColor(...hexColor(theme.sky),1);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const projection=perspective(Math.PI*.32,width/height,.1,140);
    viewProjection=multiply(projection,lookAt(cameraPosition,[0,1,-18],[0,1,0]));
    gl.uniform3fv(program.uCamera,cameraPosition);
    gl.uniform3fv(program.uFog,hexColor(theme.sky));
    box(0,-.34,-42,60,.5,110,theme.ground);
    box(0,-.06,-42,8,.12,110,theme.road);
    box(-4.35,-.04,-42,.7,.18,110,theme.city);
    box(4.35,-.04,-42,.7,.18,110,theme.city);
    for(const x of [-1.33,1.33]) {
      for(let i=0;i<16;i++) {
        const z=-i*7-(worldOffset%7);
        box(x,.012,z,.035,.025,2.8,theme.accent);
      }
    }
    drawCity(theme,time);
    entities.forEach(entity=>entity.type==="coin"?drawCoin(entity,time):drawObstacle(entity));
    drawRunner(time);
  }

  function showToast(message) {
    toast.textContent=message;
    toast.classList.add("show");
    toastTimer=1.25;
  }
  function setShopTab(nextTab) {
    tab=nextTab;
    document.querySelectorAll(".shop-tabs button").forEach(button=>button.classList.toggle("active",button.dataset.tab===tab));
    const configs={
      runners:["Runner locker","Unlock a new look with the glow coins you collect on your runs."],
      worlds:["Choose your world","Spend your coins on a fresh place to sprint."],
      membership:["Afterglow Club","A no-payment demo of the member perks for this prototype."]
    };
    shopTitle.textContent=configs[tab][0];
    shopCaption.textContent=configs[tab][1];
    shopGrid.replaceChildren();
    if(tab==="membership") { renderMembership(); return; }
    const items=tab==="runners"?runners:worlds;
    const owned=tab==="runners"?profile.ownedRunners:profile.ownedWorlds;
    const selected=tab==="runners"?profile.runner:profile.world;
    items.forEach(item=>{
      const isOwned=owned.includes(item.id),isSelected=selected===item.id;
      const card=document.createElement("article");
      card.className=`shop-card${isSelected?" selected":""}`;
      const swatch=document.createElement("span");
      swatch.className="shop-swatch";
      swatch.style.background=tab==="runners"?`linear-gradient(145deg,${item.accent},${item.color})`:`linear-gradient(145deg,${item.accent},${item.sky})`;
      const copy=document.createElement("span");copy.className="shop-copy";
      const name=document.createElement("span");name.className="shop-name";name.textContent=item.name;
      const detail=document.createElement("span");detail.className="shop-detail";
      detail.textContent=tab==="runners"?item.role:item.detail;
      copy.append(name,detail);
      const action=document.createElement("button");action.className="shop-action";
      if(isSelected) { action.textContent="Equipped";action.disabled=true; }
      else if(isOwned) action.textContent="Equip";
      else { action.textContent=`◈ ${item.price}`;action.disabled=profile.coins<item.price; }
      action.addEventListener("click",()=>selectOrBuy(item,tab,isOwned));
      card.append(swatch,copy,action);
      shopGrid.append(card);
    });
  }
  function selectOrBuy(item,kind,isOwned) {
    const ownedKey=kind==="runners"?"ownedRunners":"ownedWorlds";
    const selectedKey=kind==="runners"?"runner":"world";
    if(!isOwned) {
      if(profile.coins<item.price) return;
      profile.coins-=item.price;
      profile[ownedKey].push(item.id);
      showToast(`${item.name.toUpperCase()} UNLOCKED`);
    }
    profile[selectedKey]=item.id;
    saveProfile();
    setShopTab(kind);
  }
  function renderMembership() {
    const card=document.createElement("article");card.className="member-card";
    const badge=document.createElement("span");badge.className="member-badge";
    badge.textContent=profile.demoMember?"Demo preview active":"Prototype membership";
    const title=document.createElement("h3");title.textContent=profile.demoMember?"You're on the club preview":"More glow for every run";
    const info=document.createElement("p");
    info.textContent="Preview the Afterglow Club locally: collect double glow coins in runs and get a member badge. This is a prototype toggle only—no subscription, account, or payment is created.";
    const button=document.createElement("button");button.className="member-button";
    button.textContent=profile.demoMember?"Turn off demo preview":"Enable demo perks";
    button.addEventListener("click",()=>{profile.demoMember=!profile.demoMember;saveProfile();setShopTab("membership");});
    const note=document.createElement("p");note.className="fine-print";
    note.textContent="Demo only · No recurring billing · Your progress stays in this browser";
    card.append(badge,title,info,button,note);shopGrid.append(card);
  }
  function openShop(nextTab) {
    if(running) return;
    setShopTab(nextTab);
    startScreen.classList.add("hidden");
    pauseScreen.classList.add("hidden");
    shopScreen.classList.remove("hidden");
  }
  function closeShop() {
    shopScreen.classList.add("hidden");
    startScreen.classList.remove("hidden");
  }
  function startGame() {
    if(!rendererReady) return;
    distance=0;runCoins=0;speed=14;lane=1;jumpTimer=0;slideTimer=0;spawnTimer=.9;entities=[];
    running=true;paused=false;gameOver=false;
    scoreDisplay.textContent="00000";coinCount.textContent="0";
    startScreen.classList.add("hidden");shopScreen.classList.add("hidden");pauseScreen.classList.add("hidden");
    hud.classList.add("visible");mobileControls.classList.add("visible");
  }
  function finishGame() {
    running=false;gameOver=true;
    profile.best=Math.max(profile.best,Math.floor(distance));
    saveProfile();
    document.querySelector(".eyebrow").textContent=`Run complete · best ${profile.best} m`;
    document.querySelector("h1").innerHTML="NICE<br><span>RUN.</span>";
    document.querySelector("#menu-description").textContent=`You dashed ${Math.floor(distance)} m and banked ${runCoins} glow coins. Your total: ${profile.coins}.`;
    document.querySelector("#play-button").innerHTML="Run it back <span aria-hidden=\"true\">↗</span>";
    startScreen.classList.remove("hidden");
    hud.classList.remove("visible");mobileControls.classList.remove("visible");
  }
  function pauseGame() {
    if(!running) return;
    paused=true;pauseScreen.classList.remove("hidden");mobileControls.classList.remove("visible");
  }
  function resumeGame() {
    paused=false;pauseScreen.classList.add("hidden");mobileControls.classList.add("visible");
    lastTime=performance.now();
  }
  function exitGame() {
    running=false;paused=false;pauseScreen.classList.add("hidden");
    hud.classList.remove("visible");mobileControls.classList.remove("visible");
    startScreen.classList.remove("hidden");
  }
  function move(action) {
    if(!running||paused) return;
    if(action==="left") lane=Math.max(0,lane-1);
    if(action==="right") lane=Math.min(2,lane+1);
    if(action==="jump"&&jumpTimer<=0&&slideTimer<=0) jumpTimer=.72;
    if(action==="slide"&&jumpTimer<=0) slideTimer=.63;
  }
  function spawnEntities() {
    const column=Math.floor(Math.random()*3),roll=Math.random();
    if(roll<.47) {
      for(let i=0;i<5;i++) entities.push({type:"coin",lane:column,z:-43-i*2.25,phase:i});
    } else {
      entities.push({type:Math.random()<.58?"barrier":"gate",lane:column,z:-43,hit:false});
      if(Math.random()<.34) {
        const safeLane=(column+1+Math.floor(Math.random()*2))%3;
        for(let i=0;i<3;i++) entities.push({type:"coin",lane:safeLane,z:-44-i*2.15,phase:i+4});
      }
    }
  }
  function update(dt) {
    if(!running||paused) return;
    speed=Math.min(23,speed+dt*.2);
    distance+=dt*speed*1.6;
    worldOffset+=dt*speed;
    spawnTimer-=dt;
    if(spawnTimer<=0) {
      spawnEntities();
      spawnTimer=Math.max(.92,1.5-(speed-14)*.035)+Math.random()*.16;
    }
    if(jumpTimer>0)jumpTimer=Math.max(0,jumpTimer-dt);
    if(slideTimer>0)slideTimer=Math.max(0,slideTimer-dt);
    for(const entity of entities) {
      entity.z+=dt*speed;
      if(entity.z>-.35&&entity.z<1.65&&entity.lane===lane&&!entity.hit) {
        if(entity.type==="coin") {
          entity.hit=true;runCoins++;
          const earned=profile.demoMember?2:1;
          profile.coins+=earned;
          coinCount.textContent=String(runCoins);
          walletCount.textContent=String(profile.coins);
          if(runCoins%5===0)showToast(profile.demoMember?"DOUBLE GLOW!":"GLOWING!");
          saveProfile();
        } else {
          entity.hit=true;
          const avoided=(entity.type==="barrier"&&jumpTimer>.08)||(entity.type==="gate"&&slideTimer>.08);
          if(!avoided) { finishGame();return; }
        }
      }
    }
    entities=entities.filter(entity=>entity.z<5&&!(entity.type==="coin"&&entity.hit));
    scoreDisplay.textContent=String(Math.floor(distance)).padStart(5,"0");
  }
  function frame(now) {
    if(!lastTime) lastTime=now;
    const dt=Math.min((now-lastTime)/1000,.04);
    lastTime=now;
    update(dt);
    if(rendererReady) render(now/1000);
    if(toastTimer>0) {toastTimer-=dt;if(toastTimer<=0)toast.classList.remove("show");}
    requestAnimationFrame(frame);
  }

  document.querySelector("#play-button").addEventListener("click",startGame);
  document.querySelectorAll("[data-shop]").forEach(button=>button.addEventListener("click",()=>openShop(button.dataset.shop)));
  document.querySelectorAll(".shop-tabs button").forEach(button=>button.addEventListener("click",()=>setShopTab(button.dataset.tab)));
  document.querySelector("#close-shop").addEventListener("click",closeShop);
  document.querySelector("#pause-button").addEventListener("click",pauseGame);
  document.querySelector("#resume-button").addEventListener("click",resumeGame);
  document.querySelector("#quit-button").addEventListener("click",exitGame);
  mobileControls.querySelectorAll("button").forEach(button=>button.addEventListener("pointerdown",event=>{
    event.preventDefault();move(button.dataset.action);
  }));
  document.addEventListener("keydown",event=>{
    const map={ArrowLeft:"left",a:"left",ArrowRight:"right",d:"right",ArrowUp:"jump",w:"jump"," ":"jump",ArrowDown:"slide",s:"slide"};
    if(event.key==="Escape"&&running&&!paused) {pauseGame();return;}
    if(event.key==="Escape"&&paused) {resumeGame();return;}
    if(map[event.key]) {event.preventDefault();move(map[event.key]);}
    if((event.key==="Enter"||event.key===" ")&&!running&&!shopScreen.classList.contains("hidden")) return;
    if(event.key==="Enter"&&!running&&!paused&&shopScreen.classList.contains("hidden")) startGame();
  });
  let swipeStart=null;
  canvas.addEventListener("touchstart",event=>{const touch=event.changedTouches[0];swipeStart={x:touch.clientX,y:touch.clientY};},{passive:true});
  canvas.addEventListener("touchend",event=>{
    if(!swipeStart)return;
    const touch=event.changedTouches[0],dx=touch.clientX-swipeStart.x,dy=touch.clientY-swipeStart.y;
    if(Math.max(Math.abs(dx),Math.abs(dy))>25)move(Math.abs(dx)>Math.abs(dy)?(dx<0?"left":"right"):(dy<0?"jump":"slide"));
    swipeStart=null;
  },{passive:true});

  updateProfileUI();
  try {
    initRenderer();
    resize();
    rendererReady=true;
  } catch(error) {
    console.error("The 3D renderer could not start.",error);
    document.querySelector("#menu-description").textContent="3D graphics could not start in this browser. Try a browser with WebGL enabled.";
    document.querySelector("#play-button").disabled=true;
  }
  requestAnimationFrame(frame);
})();
