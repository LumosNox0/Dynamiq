import { createServer } from 'vite';
import assert from 'node:assert/strict';
const v=await createServer({server:{middlewareMode:true},appType:'custom'});
try {
 const f=await v.ssrLoadModule('/src/formula.ts'), r=await v.ssrLoadModule('/src/fractal.ts'), t=await v.ssrLoadModule('/src/types.ts');
 globalThis.ImageData = class { constructor(data,width,height){this.data=data;this.width=width;this.height=height;} };
 for(const expr of ['z^2+c','pow(z,3)+c','tanh(z)+c','arg(z)+c','log10(z)+c','((z+1)^2)/(z)+c']) { let c=f.compileFormula(expr); let x=c.eval(.3,.2,-.4,.5); let y=c.evalWithDerivatives(.3,.2,-.4,.5).value; assert.ok(x.every(Number.isFinite),expr); assert.ok(x.every((n,i)=>Math.abs(n-y[i])<1e-9),expr); console.log(expr,x); }
 for(const bad of ['pow(z)','pow(z,2,3)','sin(z,2)']) assert.throws(()=>f.compileFormula(bad));
 const workspace = await v.ssrLoadModule('/src/workspace.ts');
 let tree = workspace.area('1');
 tree = workspace.splitArea(tree, '1', 'horizontal', '2', 's1');
 tree = workspace.splitArea(tree, '2', 'vertical', '3', 's2');
 assert.deepEqual(workspace.areas(tree).map(a => a.id), ['1', '2', '3']);
 assert.equal(workspace.findArea(tree, '3').editor, 'fractal');
 assert.equal(workspace.findArea(tree, 'missing'), null);
 tree = workspace.setSplitRatio(tree, 's2', 2);
 assert.equal(tree.second.ratio, 0.9);
 assert.equal(workspace.setSplitRatio(tree, 's2', NaN).second.ratio, 0.9);
 tree = workspace.closeArea(tree, '1');
 assert.deepEqual(workspace.areas(tree).map(a => a.id), ['2', '3']);
 tree = workspace.closeArea(tree, '2');
 assert.equal(workspace.closeArea(tree, '3').id, '3');
 const deep = await v.ssrLoadModule('/src/deep-math.ts');
 const deepView = { centerRe:'-2',centerIm:'0',scale:'1e-40',maxIter:256,digits:100 };
 // Independently generated with Python decimal at 120-digit precision.
 assert.deepEqual([...deep.renderDeepMandelbrot(deepView,5,2).iter],[68,68,69,70,70,68,68,69,256,256]);
 const shifted = deep.panDeep(deepView,1,0);
 assert.notEqual(shifted.centerRe,deepView.centerRe,'pan preserves changes beyond binary64');
 assert.equal(deep.panDeep(shifted,-1,0).centerRe,'-2');
 const anchored = deep.zoomDeep(deepView,0,0,4,2,'0.5');
 assert.equal(anchored.centerRe,'-2.0000000000000000000000000000000000000001');
 assert.equal(deep.normalizeDeepView({...deepView,digits:32}).digits,64);
 const ultra = deep.normalizeDeepView({...deepView,scale:'1e-700',digits:32});
 assert.equal(ultra.digits,724);
 assert.notEqual(deep.panDeep(ultra,1,0).centerRe, ultra.centerRe, 'pan preserves precision past 512 digits');
 assert.equal(deep.panDeep(deep.panDeep(ultra,1,0),-1,0).centerRe, '-2');
 // Independently generated using Python decimal at 800 digits.
 assert.deepEqual([...deep.renderDeepMandelbrot({...ultra, maxIter:2000},2,2).iter], [1165,1165,1165,2000]);
 assert.throws(()=>deep.normalizeDeepView({...deepView,scale:'1e-100000'}), /needs more/);
 assert.throws(()=>deep.normalizeDeepView({...deepView,scale:'0'}));
 // Reuse is restricted to exactly matching samples and iteration settings.
 const original = {...deepView, centerRe:'-0.75', centerIm:'0.1', scale:'1e-40', digits:100, maxIter:32};
 const field = deep.renderDeepMandelbrot(original, 6, 4);
 const shiftedRight = deep.panDeep(original, 1, 0);
 assert.deepEqual(deep.deepReuseOffset(original, shiftedRight, 6, 4), {x:-1,y:0});
 const fresh = deep.renderDeepMandelbrot(shiftedRight, 6, 4);
 const reused = deep.renderDeepMandelbrot(shiftedRight, 6, 4, undefined, {view:original,field});
 assert.deepEqual([...reused.iter], [...fresh.iter]);
 assert.deepEqual([...reused.mu], [...fresh.mu]);
 assert.deepEqual([...reused.sign], [...fresh.sign]);
 const marked = {...field, iter:field.iter.slice()}; marked.iter[0] = -123;
 assert.equal(deep.renderDeepMandelbrot(shiftedRight,6,4,undefined,{view:original,field:marked}).iter[1],-123,'matching old pixel reused');
 assert.equal(deep.deepReuseOffset(original, deep.panDeep(original,0.5,0),6,4),null,'fractional shifts are not reused');
 assert.equal(deep.deepReuseOffset(original, {...shiftedRight,maxIter:64},6,4),null,'iteration changes invalidate cache');
 assert.equal(deep.deepReuseOffset(original, {...shiftedRight,digits:101},6,4),null,'precision changes invalidate cache');
 assert.equal(deep.deepReuseOffset(original, deep.zoomDeep(original,3,2,6,4,'0.5'),6,4),null,'zoom changes invalidate cache');
 assert.throws(()=>deep.normalizeDeepView({...deepView,centerRe:'NaN'}));
 const { clipSegment } = await v.ssrLoadModule('/src/geometry.ts');
 assert.deepEqual(clipSegment(-10,5,20,5,10,10), [0,5,10,5]);
 assert.equal(clipSegment(-10,-5,20,-5,10,10), null);
 assert.deepEqual(clipSegment(5,-5,5,15,10,10), [5,0,5,10]);
 assert.equal(clipSegment(Infinity,0,1,1,10,10), null);
 const { analyzeOrbit, orbitToCsv } = await v.ssrLoadModule('/src/analysis.ts');
 const stats = analyzeOrbit({points:[{re:0,im:0},{re:3,im:4},{re:6,im:8}],escaped:true,escapeIter:2,source:'web'});
 assert.equal(stats.minMagnitude,0); assert.equal(stats.maxMagnitude,10); assert.equal(stats.finalMagnitude,10); assert.equal(stats.lastStep,5);
 assert.equal(analyzeOrbit({points:[{re:NaN,im:0}],escaped:true,escapeIter:1,source:'web'}).finalMagnitude,null);
 const period2 = { points: Array.from({length: 12}, (_, i) => ({re:i % 2, im:0})), escaped:false, escapeIter:null, source:'web' };
 assert.equal(analyzeOrbit(period2).apparentPeriod, 2);
 assert.equal(analyzeOrbit({...period2,escaped:true}).apparentPeriod, null);
 assert.match(orbitToCsv(period2), /^iteration,real,imaginary,magnitude\n0,0,0,0/);
 const base={preset:'mandelbrot',formula:'z^2+c',customSeedMode:'auto',customZ0Re:0,customZ0Im:0,juliaRe:-.745,juliaIm:.186,maxIter:64,bailoutRadius:4,outcolorMode:'smooth',flipIm:false,palette:'cobalt',view:{centerRe:0,centerIm:0,scale:4/64}};
 const gpu = await v.ssrLoadModule('/src/gpu.ts');
 assert.equal(gpu.supportsGpu(base), true);
 assert.equal(gpu.supportsGpu({...base, view:{...base.view,scale:1e-12}}), false);
 assert.equal(gpu.supportsGpu({...base,preset:'custom'}), false);
 assert.equal(gpu.supportsGpu({...base,outcolorMode:'distance'}), false);
 assert.equal(gpu.supportsGpu({...base,view:{...base.view,scale:1e50}}), false);
 const zoom = await v.ssrLoadModule('/src/zoom.ts');
 assert.ok(zoom.scaleBy(1e-14, 0.1) < 1e-14);
 assert.ok(zoom.scaleBy(0.2, 2) > 0.2);
 assert.equal(zoom.scaleBy(1e100, 100), zoom.MAX_SCALE);
 assert.equal(zoom.scaleBy(1e-300, 0.001), zoom.MIN_SCALE);
 assert.equal(zoom.precisionLimited({centerRe:-0.75,centerIm:0,scale:1e-18}),true);
 assert.equal(zoom.precisionLimited({centerRe:-0.75,centerIm:0,scale:1e-6}),false);
 assert.equal(gpu.renderGpuField(64,48,base), null); // No DOM/WebGL: graceful fallback.
 for (const preset of Object.keys(t.PRESET_META)) { const field=r.renderEscapeField(64,48,{...base,preset},f.compileFormula('z^2+c'),false); let u=new Set(field.iter).size; console.log(preset,'bands',u); assert.ok(u>2,preset); for (const mode of ['smooth','bands','binary','distance','angle','trap-min','trap-max','trap-mean']) {let image=r.colorizeEscapeField(field,'cobalt',mode); assert.equal(image.data.length,64*48*4); assert.ok(image.data.every(Number.isFinite));} }
 const a=r.renderEscapeField(64,48,{...base,preset:'mandelbrot'},null,false); const b=r.renderEscapeField(64,48,{...base,preset:'custom'},f.compileFormula('z^2+c'),false); assert.deepEqual(a.iter,b.iter); console.log('custom quadratic equals built-in');
} finally {await v.close()}
