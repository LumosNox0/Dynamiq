
# Dynamiq

## An interactive GUI workbench for visualizing escape-time fractals, dynamical systems, and complex function iteration.

Dynamiq provides a responsive graphical interface for iterating mathematical functions across the complex plane. Designed for both visual exploration and mathematical precision, it enables you to analyze convergence, divergence, and orbital behavior in real time.

## Key Features

• Interactive Complex Plane: Pan, zoom, and explore regions of convergence and divergence in real time.
• Custom Function Iteration: Define and iterate custom escape-time formulas (e.g., \(z_{n+1} = z_n^2 + c\)) with adjustable bailout thresholds and maximum iteration counts.
• Orbit Inspector: Click or hover over any point in the plane to trace its discrete orbital path step-by-step.
• Customizable Color Mapping: Visualize escape velocities and interior basins using smooth gradients and custom palettes.
• High-Resolution Export: Render and save crisp, high-DPI snapshots of your current viewport and parameter states.


## Usage

1. Select or Enter a Formula: Choose a built-in preset (such as the Mandelbrot or Julia sets) or input a custom iterative expression.
2. Adjust Parameters: Tune the Max Iterations for finer boundary detail and modify the Bailout Radius to control divergence detection.
3. Navigate the Viewport: Use your mouse scroll wheel to zoom into boundary regions and click-and-drag to pan across the plane.
4. Inspect Orbits: Toggle the orbit overlay to observe how individual starting values spiral toward fixed points or escape to infinity.

### Views and color

The preset menu includes Celtic, a magnet-like rational map, Phoenix, and Newton, plus a library of Julia constants. The Help dialog documents expression syntax, including `arg`, `log10`, `tanh`, and two-argument `pow`.

Use **Share & Saved Views** to copy a link to the current viewport and settings, or save named views in local browser/app storage. Links include custom palette data; they open in a compatible hosted instance of Dynamiq (a desktop app's local URL is not a public website). Saved views are local to the current browser or app profile. The Custom palette can be edited by stop position and RGB values, randomized, and imported/exported as JSON. Positions must be unique and include 0 and 1.

Color mapping offers escape angle, distance estimation, and minimum/maximum/mean orbit traps. Distance estimates for non-holomorphic maps are approximations, and unsupported or singular derivatives fall back to smooth coloring.

### Development

Run `npm install`, `npm run dev -- --host 0.0.0.0`, `npm test`, and `npm run build`. The Windows desktop application is built with Tauri and Rust via the GitHub Actions workflow.

### Comparison and touch

Enable **A/B comparison** to open a second plane. Click or interact with either view to select it; the inspector edits the selected view, including formula, seed, colors, Julia constant and iteration parameters. Custom expressions in B update as you type or when you press Apply. Drag the divider (or focus it and use the arrow keys) to resize the views. B renders a lower-resolution preview while navigating and refines after interaction. Use **Copy A settings** to start from A, or **Link navigation** to keep centers and scale synchronized. Drag, scroll or pinch to navigate either view. Custom palette data is shared. Orbit, landmarks, saved views and backend controls currently apply only to A and are hidden when B is selected; B supports its own zoom, reset and PNG export.

On a touchscreen, drag the main plane with one finger and pinch with two fingers to zoom around the gesture midpoint. With Orbit Overlay enabled, tap to pin or unpin the sampled orbit. The orbit card reports the range and final magnitude and last step size; these numerical samples do not prove boundedness or convergence.

### Rendering backend

The first native-rendering phase runs supported Mandelbrot, Julia, Burning Ship, Tricorn and cubic Multibrot fields on a Rust background worker in the Tauri app for smooth, bands and binary coloring. Other presets, custom expressions, advanced coloring, oversized requests and the browser use the existing JavaScript renderer. Interactive previews and view B also use JavaScript. The optional experimental WebGL2 backend supports Mandelbrot and Julia with smooth, bands and binary coloring at moderate zoom. It uses float32 and falls back when precision or features are unsuitable. Select a backend in Color Mapping; the badge shows what actually rendered. The benchmark button measures one 320×180 field render per available backend, including GPU/Rust transfer but excluding colorization; compare results on the target device rather than assuming the GPU is faster.

The orbit inspector includes a table (first 100 sampled points), a complete CSV export, and approximate convergence or periodicity indicators. These are numerical heuristics, not mathematical proofs.

Zooming is no longer restricted to the old fixed limits. The app warns when adjacent coordinates may collapse because its CPU renderers use double precision; zooming beyond that point does not add real detail. The ordinary A/B renderers remain double precision; the GPU path falls back at deep zooms.

### Experimental high-precision Mandelbrot

Use **Experimental Mandelbrot deep zoom** in Viewport & Export to open an independent 240×160 viewport. Enter decimal center coordinates and units per pixel as strings, set 32–512 decimal digits, then Render. Precision is increased automatically when the chosen scale needs extra guard digits. Zoom with the wheel or buttons, and pan by dragging; the view retains decimal precision through navigation. Save deep views locally or copy their links; these are separate from ordinary A/B views and bookmarks. Coordinates copied from an ordinary view cannot recover digits that were already lost to double precision.

This first phase uses direct decimal arithmetic in a cancellable browser worker, including inside Tauri. It is limited to Mandelbrot, scale 1e-300 or larger, 2000 iterations, and 512 digits. It may be slow and results are rounded numerical approximations, not proven error bounds. Rust arbitrary-precision rendering, perturbation acceleration with glitch detection and fallback, Julia and other presets, and integration into the main A/B viewport remain future work.
