import { PYTHON_EXECUTABLE } from "../python-utils";
import express from 'express';
import { spawn } from 'child_process';

const router = express.Router();

// Install Python packages dynamically
router.post('/install', async (req, res) => {
  try {
    const { packages } = req.body;

    if (!packages || !Array.isArray(packages)) {
      return res.status(400).json({
        success: false,
        error: 'Packages array is required'
      });
    }

    // Sanitize package names (basic security)
    const sanitizedPackages = packages.filter(pkg =>
      typeof pkg === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9_.-]*(?:(?:==|>=|<=|!=|>|<)[a-zA-Z0-9_.-]+)?$/.test(pkg) &&
      pkg.length < 100
    );

    if (sanitizedPackages.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No valid packages provided'
      });
    }

    console.log(`📦 Installing packages: ${sanitizedPackages.join(', ')}`);

    // Install packages using pip
    const installProcess = spawn(PYTHON_EXECUTABLE, ['-m','pip', 'install', '--no-cache-dir', ...sanitizedPackages], {
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';

    installProcess.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    installProcess.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    installProcess.on('close', (code) => {
      if (code === 0) {
        console.log(`✅ Successfully installed: ${sanitizedPackages.join(', ')}`);
        res.json({
          success: true,
          packages: sanitizedPackages,
          output: stdout,
          message: `Successfully installed ${sanitizedPackages.length} package(s)`
        });
      } else {
        console.error(`❌ Failed to install packages: ${stderr}`);
        res.status(500).json({
          success: false,
          error: 'Package installation failed',
          output: stderr,
          packages: sanitizedPackages
        });
      }
    });

    installProcess.on('error', (error) => {
      console.error(`❌ Package installation error: ${error.message}`);
      res.status(500).json({
        success: false,
        error: `Installation process failed: ${error.message}`
      });
    });

  } catch (error) {
    console.error('Package installation error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to install packages'
    });
  }
});

// List installed packages
router.get('/list', async (req, res) => {
  try {
    const listProcess = spawn(PYTHON_EXECUTABLE, ['-m','pip', 'list', '--format=json'], {
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';

    listProcess.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    listProcess.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    listProcess.on('close', (code) => {
      if (code === 0) {
        try {
          const packages = JSON.parse(stdout);
          res.json({
            success: true,
            packages: packages
          });
        } catch (parseError) {
          res.status(500).json({
            success: false,
            error: 'Failed to parse package list'
          });
        }
      } else {
        res.status(500).json({
          success: false,
          error: 'Failed to list packages',
          output: stderr
        });
      }
    });

  } catch (error) {
    console.error('Package list error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to list packages'
    });
  }
});

export default router;
