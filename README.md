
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
