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
 assert.equal(gpu.supportsGpu({...base, view:{...base.view,scale:1e-12}}), true);
 assert.equal(gpu.supportsGpu({...base, view:{...base.view,scale:1e-15}}), false);
 for (const gp of ['mandelbrot','julia','burning_ship','tricorn','multibrot3','celtic']) assert.equal(gpu.supportsGpu({...base,preset:gp}), true, `gpu supports ${gp}`);
 assert.equal(gpu.supportsGpu({...base,preset:'custom'}), false);
 assert.equal(gpu.supportsGpu({...base,outcolorMode:'distance'}), false);
 assert.equal(gpu.supportsGpu({...base,interiorMode:'lyapunov'}), false);
 assert.equal(gpu.supportsGpu({...base,reliefShading:true}), false);
 assert.equal(gpu.supportsGpu({...base,supersample:2}), false);
 assert.equal(gpu.supportsGpu({...base,view:{...base.view,scale:1e50}}), false);
 const zoom = await v.ssrLoadModule('/src/zoom.ts');
 assert.ok(zoom.scaleBy(1e-14, 0.1) < 1e-14);
 assert.ok(zoom.scaleBy(0.2, 2) > 0.2);
 assert.equal(zoom.scaleBy(1e100, 100), zoom.MAX_SCALE);
 assert.equal(zoom.scaleBy(1e-300, 0.001), zoom.MIN_SCALE);
 assert.equal(zoom.precisionLimited({centerRe:-0.75,centerIm:0,scale:1e-18}),true);
 assert.equal(zoom.precisionLimited({centerRe:-0.75,centerIm:0,scale:1e-6}),false);
 assert.equal(gpu.renderGpuField(64,48,base), null); // No DOM/WebGL: graceful fallback.
  for (const preset of Object.keys(t.PRESET_META)) { const field=r.renderEscapeField(64,48,{...base,preset},f.compileFormula('z^2+c'),false); let u=new Set(field.iter).size; console.log(preset,'bands',u); assert.ok(u>2,preset); for (const mode of ['smooth','bands','binary','distance','angle','root-basin','trap-min','trap-max','trap-mean']) {let image=r.colorizeEscapeField(field,'cobalt',mode); assert.equal(image.data.length,64*48*4); assert.ok(image.data.every(Number.isFinite));} }
  const a=r.renderEscapeField(64,48,{...base,preset:'mandelbrot'},null,false); const b=r.renderEscapeField(64,48,{...base,preset:'custom'},f.compileFormula('z^2+c'),false); assert.deepEqual(a.iter,b.iter); console.log('custom quadratic equals built-in');
  assert.throws(() => f.compileFormula('('.repeat(80) + 'z' + ')'.repeat(80)), /deeply nested/i);
  const airplane = t.JULIA_PRESETS.find(j => j.id === 'airplane');
  assert.ok(airplane && Math.abs(airplane.re - -1.754877666) < 1e-6 && airplane.im === 0, 'Airplane Julia constant');
  const magField = r.renderEscapeField(64, 48, { ...base, preset: 'magnet', outcolorMode: 'distance' }, null, false);
  assert.ok(magField.dist.some(d => Number.isFinite(d) && d > 0), 'magnet produces finite distance estimates');
  const trapFieldA = r.renderEscapeField(64, 48, { ...base, preset: 'mandelbrot', outcolorMode: 'trap-min' }, null, true);
  const trapFieldB = r.renderEscapeField(64, 48, { ...base, preset: 'mandelbrot', outcolorMode: 'trap-min' }, null, false);
  assert.deepEqual(trapFieldA.trapMin, trapFieldB.trapMin, 'solid guessing skipped for trap modes');
  const pRes = deep.renderDeepMandelbrot(deepView, 5, 2);
  assert.equal(pRes.mode, 'perturbation');
  assert.equal(deep.renderDeepMandelbrot({ ...ultra, maxIter: 2000 }, 2, 2).mode, 'perturbation');
  // Newton root-basin colors converged pixels into multiple distinct hues
  const nwField = r.renderEscapeField(48, 36, { ...base, preset: 'newton', outcolorMode: 'root-basin' }, null, false);
  assert.ok(nwField.root && new Set(nwField.root).size >= 3, 'newton root-basin assigns multiple roots');
  const nwImg = r.colorizeEscapeField(nwField, 'cobalt', 'root-basin');
  assert.equal(nwImg.data.length, 48 * 36 * 4);
  // Domain coloring produces varied phase/magnitude pixels
  const domField = r.renderEscapeField(32, 24, { ...base, preset: 'custom', outcolorMode: 'domain' }, f.compileFormula('z^3 - 1'), false);
  assert.ok(domField.domainPhase && domField.domainMag, 'domain buffers allocated');
  const domImg = r.colorizeEscapeField(domField, 'cobalt', 'domain');
  assert.ok(new Set(domImg.data).size > 20, 'domain coloring produces varied colors');
  // Editable parameters (p, a, b) affect Phoenix and custom formulas
  const phx1 = r.renderEscapeField(32, 24, { ...base, preset: 'phoenix', paramP: 0.5 }, null, false);
  const phx2 = r.renderEscapeField(32, 24, { ...base, preset: 'phoenix', paramP: -0.5 }, null, false);
  assert.notDeepEqual([...phx1.iter], [...phx2.iter], 'phoenix damping p changes render');
  const cFormula = f.compileFormula('a*z^2 + b*z + p*c');
  const cf1 = cFormula.eval(0.5, 0.2, 0.3, -0.4, { a: 1, b: 0, p: 0.5 });
  const cf2 = cFormula.eval(0.5, 0.2, 0.3, -0.4, { a: 2, b: 0.5, p: 1.0 });
  assert.ok(Math.hypot(cf1[0] - cf2[0], cf1[1] - cf2[1]) > 0.1, 'formula params a, b, p take effect');
  // Interior modes & relief shading & supersampling
  for (const interiorMode of ['lyapunov', 'curvature', 'stripe']) {
    const intField = r.renderEscapeField(32, 24, { ...base, preset: 'mandelbrot', interiorMode }, null, true);
    const img = r.colorizeEscapeField(intField, 'cobalt', 'smooth', 0, interiorMode, true);
    assert.equal(img.data.length, 32 * 24 * 4);
    assert.ok(img.data.every(Number.isFinite));
  }
  const aaImg = r.renderSupersampledImageData(24, 18, { ...base, supersample: 2, reliefShading: true }, null, 0, true);
  assert.equal(aaImg.data.length, 24 * 18 * 4);
  // Deep zoom multi-preset renders
  for (const dp of ['julia', 'multibrot3', 'burning_ship']) {
    const dv = { preset: dp, centerRe: '0', centerIm: '0', scale: '0.25', maxIter: 32, digits: 48, juliaRe: '-0.75', juliaIm: '0.11' };
    const df = deep.renderDeepFractal(dv, 12, 8);
    assert.equal(df.iter.length, 96, `deep ${dp} length`);
    assert.ok(new Set(df.iter).size > 1, `deep ${dp} varies`);
  }
  // Regression: Floatexp perturbation + Zhuoran rebasing matches exact decimal.js on active boundaries
  const { default: Decimal } = await import('decimal.js');
  const exactDeep = (view, w, h) => {
    const D = Decimal.clone({ precision: Math.max(80, view.digits) });
    const re = new D(view.centerRe), im = new D(view.centerIm), sc = new D(view.scale);
    const out = new Int32Array(w * h);
    for (let y = 0; y < h; y++) {
      const ci = im.plus(sc.mul(h / 2 - y));
      for (let x = 0; x < w; x++) {
        const cr = re.plus(sc.mul(x - w / 2));
        let zr = new D(0), zi = new D(0), n = 0;
        while (n < view.maxIter && zr.mul(zr).plus(zi.mul(zi)).lte(16)) {
          if (view.preset === 'burning_ship') {
            const ax = zr.abs(), ay = zi.abs();
            const nr = ax.mul(ax).minus(ay.mul(ay)).plus(cr);
            zi = ax.mul(ay).mul(2).plus(ci);
            zr = nr;
          } else if (view.preset === 'multibrot3') {
            const r2 = zr.mul(zr), i2 = zi.mul(zi);
            const nr = zr.mul(r2.minus(i2.mul(3))).plus(cr);
            zi = zi.mul(r2.mul(3).minus(i2)).plus(ci);
            zr = nr;
          } else {
            const rr = zr.mul(zr), ii = zi.mul(zi);
            zi = zr.mul(zi).mul(2).plus(ci);
            zr = rr.minus(ii).plus(cr);
          }
          n++;
        }
        out[y * w + x] = n;
      }
    }
    return out;
  };
  for (const regView of [
    { preset: 'burning_ship', centerRe: '-1.755', centerIm: '-0.025', scale: '1e-7', maxIter: 80, digits: 64 },
    { preset: 'burning_ship', centerRe: '-1.8', centerIm: '0', scale: '1e-10', maxIter: 100, digits: 64 },
    { preset: 'multibrot3', centerRe: '0.38504284540827016', centerIm: '0', scale: '1e-6', maxIter: 200, digits: 64 },
  ]) {
    const got = deep.renderDeepFractal(regView, 12, 10);
    assert.equal(got.mode, 'perturbation', `perturbation mode for ${regView.preset}`);
    assert.deepEqual([...got.iter], [...exactDeep(regView, 12, 10)], `exact decimal match for ${regView.preset} @ ${regView.centerRe}`);
  }
  console.log('PASS extra checks: all 10 new features verified');

  // --- Differentiating features tests ---
  // 1. Round-trip PNG recipe embedding & extraction
  const recipeMod = await v.ssrLoadModule('/src/png-recipe.ts');
  const minimalPng = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, // signature
    0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, // IHDR 1x1
    0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130, // IEND
  ]);
  const savedSample = {
    version: 1, preset: 'mandelbrot', formula: 'z^2+c', customSeedMode: 'auto',
    customZ0Re: 0, customZ0Im: 0, juliaRe: -0.745, juliaIm: 0.186,
    maxIter: 128, bailoutRadius: 4, outcolorMode: 'smooth', flipIm: false,
    palette: 'cobalt', colorPhase: 0.25, view: { centerRe: -0.5, centerIm: 0, scale: 0.01 },
  };
  const embedded = recipeMod.embedRecipeInPngBytes(minimalPng, recipeMod.makeSavedViewRecipe(savedSample));
  assert.ok(embedded.length > minimalPng.length, 'PNG tEXt chunk added');
  const extracted = recipeMod.extractRecipeFromPngBytes(embedded);
  assert.deepEqual(extracted?.savedView, savedSample, 'PNG savedView recipe round-trips cleanly');
  const deepSample = { version: 1, deepView: { preset: 'mandelbrot', centerRe: '-0.75', centerIm: '0.1', scale: '1e-40', maxIter: 256, digits: 80 } };
  const deepExtracted = recipeMod.extractRecipeFromPngBytes(recipeMod.embedRecipeInPngBytes(minimalPng, deepSample));
  assert.deepEqual(deepExtracted?.deepView, deepSample.deepView, 'PNG deepView recipe round-trips cleanly');
  assert.equal(recipeMod.extractRecipeFromPngBytes(minimalPng), null, 'plain PNG returns null recipe');

  // 2. Dual-orbit Butterfly Effect, Critical-Point Finder, Cycle Period Finder
  const dyn = await v.ssrLoadModule('/src/dynamics-tools.ts');
  const dual = dyn.computeDualOrbit('mandelbrot', { re: 0, im: 0 }, { re: -0.75, im: 0.01 }, 1e-6, 64, 4, null);
  assert.ok(dual.primary.points.length > 2 && dual.perturbed.points.length > 2, 'dual orbit returns trajectories');
  assert.ok(dual.separations.length > 1, 'dual orbit tracks separation history');
  assert.ok(dual.lyapunovEstimate === null || Number.isFinite(dual.lyapunovEstimate), 'lyapunov estimate is finite or null');
  const crits = dyn.findCriticalPoints(f.compileFormula('z^2+c'));
  assert.ok(crits.some(pt => Math.hypot(pt.re, pt.im) < 1e-4), 'finds critical point z=0 for z^2+c');
  const p2 = dyn.detectCyclePeriod('mandelbrot', { re: 0, im: 0 }, { re: -1.0, im: 0.0 }, 200, 4, null);
  assert.equal(p2, 2, 'detects period-2 bulb at c = -1');

  // 3. Layer-based coloring compositor
  const layers = r.createDefaultColorLayers('smooth', 'lyapunov', true);
  assert.ok(layers.length >= 3, 'creates default compositor stack');
  assert.equal(gpu.supportsGpu({ ...base, layers }), false, 'GPU skipped when compositor layers enabled');
  const layerField = r.renderEscapeField(32, 24, { ...base, layers }, null, true);
  const compImg = r.colorizeEscapeField(layerField, 'cobalt', 'smooth', 0, 'lyapunov', false, layers);
  assert.equal(compImg.data.length, 32 * 24 * 4);
  assert.ok(compImg.data.every(Number.isFinite), 'compositor output finite RGBA');

  // 4. Buddhabrot / Nebulabrot density accumulation
  const bb = await v.ssrLoadModule('/src/buddhabrot.ts');
  const hist = bb.createBuddhabrotHistogram(48, 36);
  const bbOpts = { preset: 'mandelbrot', mode: 'nebulabrot', width: 48, height: 36, samples: 4000, maxIterR: 80, maxIterG: 40, maxIterB: 20, exposure: 1.5, gamma: 0.5 };
  bb.accumulateBuddhabrotBatch(hist, bbOpts, 4000);
  assert.ok(hist.hits > 0, 'buddhabrot records escaping trajectory hits');
  const bbImg = bb.renderBuddhabrotImageData(hist, bbOpts);
  assert.equal(bbImg.data.length, 48 * 36 * 4);
  assert.ok(bbImg.data.some((val, idx) => idx % 4 !== 3 && val > 0), 'buddhabrot renders lit density pixels');

  // 5. Keyframe animation timeline log-scale interpolation
  const tl = await v.ssrLoadModule('/src/timeline.ts');
  const kf0 = { id: 'a', label: 'A', centerRe: 0, centerIm: 0, scale: 1, colorPhase: 0, juliaRe: 0, juliaIm: 0, paramP: 0.5, paramA: 1, paramB: 0, easing: 'linear' };
  const kf1 = { id: 'b', label: 'B', centerRe: 2, centerIm: -4, scale: 0.01, colorPhase: 1, juliaRe: 1, juliaIm: -1, paramP: -0.5, paramA: 2, paramB: 1, easing: 'linear' };
  const mid = tl.sampleTimeline([kf0, kf1], 0.5);
  assert.ok(Math.abs(mid.scale - 0.1) < 1e-6, 'timeline interpolates zoom scale in log-space');
  assert.ok(Math.abs(mid.centerRe - 1) < 1e-6 && Math.abs(mid.centerIm - -2) < 1e-6, 'timeline interpolates center linearly');

  console.log('PASS differentiating features: PNG recipes, dual-orbit, critical points, period finder, compositor, buddhabrot, timeline');
} finally {await v.close()}
