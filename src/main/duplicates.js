const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const SKIP_DIRS = new Set([
  '$recycle.bin',
  'system volume information',
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'node_modules',
  '.git',
  'recovery',
  'perflogs'
]);

function normPath(p) {
  return path.resolve(p).toLowerCase().replace(/[\\\/]+$/, '');
}

function isInsideDir(filePathNorm, dirPathNorm) {
  return filePathNorm === dirPathNorm || filePathNorm.startsWith(dirPathNorm + '\\') || filePathNorm.startsWith(dirPathNorm + '/');
}

async function partialHash(filePath, size) {
  const chunkSize = 16384; // 16 KB
  const fh = await fsp.open(filePath, 'r');
  try {
    const hash = crypto.createHash('sha256');
    hash.update(String(size));
    const buf1 = Buffer.alloc(Math.min(chunkSize, size));
    await fh.read(buf1, 0, buf1.length, 0);
    hash.update(buf1);
    if (size > chunkSize) {
      const len2 = Math.min(chunkSize, size - chunkSize);
      const buf2 = Buffer.alloc(len2);
      await fh.read(buf2, 0, len2, size - len2);
      hash.update(buf2);
    }
    return hash.digest('hex');
  } finally {
    await fh.close();
  }
}

async function fullHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function walkRoot(rootPath, side, filesByNorm, dirEntriesMap, cancelToken) {
  const resolvedRoot = path.resolve(rootPath);
  const stack = [resolvedRoot];

  while (stack.length > 0) {
    if (cancelToken && cancelToken.cancelled) return;
    const currentDir = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(currentDir, { withFileTypes: true });
    } catch (_) {
      continue;
    }

    const dirNorm = normPath(currentDir);
    if (!dirEntriesMap.has(dirNorm)) {
      dirEntriesMap.set(dirNorm, {
        path: currentDir,
        norm: dirNorm,
        sides: new Set([side]),
        childDirs: [],
        files: []
      });
    } else {
      dirEntriesMap.get(dirNorm).sides.add(side);
    }
    const dirObj = dirEntriesMap.get(dirNorm);

    for (const entry of entries) {
      if (cancelToken && cancelToken.cancelled) return;
      const nameLower = entry.name.toLowerCase();
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(nameLower)) continue;
        const childNorm = normPath(fullPath);
        if (!dirObj.childDirs.includes(childNorm)) {
          dirObj.childDirs.push(childNorm);
        }
        stack.push(fullPath);
      } else if (entry.isFile()) {
        let st;
        try {
          st = await fsp.stat(fullPath);
        } catch (_) {
          continue;
        }
        if (st.size <= 0) continue;
        const fNorm = normPath(fullPath);
        let rec = filesByNorm.get(fNorm);
        if (!rec) {
          rec = {
            path: fullPath,
            norm: fNorm,
            name: entry.name,
            size: st.size,
            sides: new Set([side]),
            hash: null
          };
          filesByNorm.set(fNorm, rec);
        } else {
          rec.sides.add(side);
        }
        if (!dirObj.files.includes(rec)) {
          dirObj.files.push(rec);
        }
      }
    }
  }
}

async function scanDuplicates(pathA, pathB, cancelToken = { cancelled: false }) {
  if (!pathA || !fs.existsSync(pathA)) {
    throw new Error('First path does not exist.');
  }
  const effectiveB = pathB && pathB.trim() ? pathB.trim() : pathA;
  if (!fs.existsSync(effectiveB)) {
    throw new Error('Second path does not exist.');
  }

  const normA = normPath(pathA);
  const normB = normPath(effectiveB);
  const sameRoot = normA === normB;

  const filesByNorm = new Map();
  const dirEntriesMap = new Map();

  await walkRoot(pathA, 'A', filesByNorm, dirEntriesMap, cancelToken);
  if (!sameRoot) {
    await walkRoot(effectiveB, 'B', filesByNorm, dirEntriesMap, cancelToken);
  }
  if (cancelToken.cancelled) return { cancelled: true, duplicateFolders: [], duplicateFiles: [] };

  const allFiles = Array.from(filesByNorm.values());

  // Stage 1: Group by exact byte size
  const bySize = new Map();
  for (const f of allFiles) {
    let arr = bySize.get(f.size);
    if (!arr) {
      arr = [];
      bySize.set(f.size, arr);
    }
    arr.push(f);
  }

  // Stage 2: Partial hash for same-size candidates
  const byPartial = new Map();
  for (const [, group] of bySize) {
    if (group.length < 2) continue;
    for (const f of group) {
      if (cancelToken.cancelled) return { cancelled: true, duplicateFolders: [], duplicateFiles: [] };
      try {
        const ph = await partialHash(f.path, f.size);
        let arr = byPartial.get(ph);
        if (!arr) {
          arr = [];
          byPartial.set(ph, arr);
        }
        arr.push(f);
      } catch (_) {}
    }
  }

  // Stage 3: Full SHA-256 hash for partial-hash matches
  const byFullHash = new Map();
  for (const [, group] of byPartial) {
    if (group.length < 2) continue;
    for (const f of group) {
      if (cancelToken.cancelled) return { cancelled: true, duplicateFolders: [], duplicateFiles: [] };
      try {
        const fh = await fullHash(f.path);
        f.hash = fh;
        let arr = byFullHash.get(fh);
        if (!arr) {
          arr = [];
          byFullHash.set(fh, arr);
        }
        arr.push(f);
      } catch (_) {}
    }
  }

  // Stage 4: Bottom-up Merkle folder signatures to detect exact duplicate folders!
  // Assign a unique marker to non-duplicate files so unique folders never falsely collide.
  let uniqueSeq = 0;
  for (const f of allFiles) {
    if (!f.hash) {
      f.hash = `U${++uniqueSeq}:${f.size}`;
    }
  }

  const dirsByDepth = Array.from(dirEntriesMap.values()).sort(
    (a, b) => b.norm.split(/[\\\/]/).length - a.norm.split(/[\\\/]/).length
  );

  const folderSigMap = new Map(); // sig -> array of dir info
  const dirComputed = new Map(); // dirNorm -> { sig, totalSize, fileCount, hasUnique }

  for (const dir of dirsByDepth) {
    let totalSize = 0;
    let fileCount = 0;
    let hasUnique = false;
    const parts = [];

    const sortedFiles = [...dir.files].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    for (const f of sortedFiles) {
      totalSize += f.size;
      fileCount += 1;
      if (f.hash.startsWith('U')) hasUnique = true;
      parts.push(`F:${f.name.toLowerCase()}:${f.size}:${f.hash}`);
    }

    const sortedSubdirs = [...dir.childDirs].sort((a, b) => a.localeCompare(b));
    for (const subNorm of sortedSubdirs) {
      const sub = dirComputed.get(subNorm);
      if (!sub || sub.fileCount === 0) continue;
      totalSize += sub.totalSize;
      fileCount += sub.fileCount;
      if (sub.hasUnique) hasUnique = true;
      const subName = path.basename(subNorm);
      parts.push(`D:${subName}:${sub.totalSize}:${sub.sig}`);
    }

    if (fileCount === 0 || totalSize === 0) {
      dirComputed.set(dir.norm, { sig: '', totalSize: 0, fileCount: 0, hasUnique: true });
      continue;
    }

    const sig = hasUnique
      ? `UD:${++uniqueSeq}`
      : crypto.createHash('sha256').update(parts.join('|')).digest('hex');

    dirComputed.set(dir.norm, { sig, totalSize, fileCount, hasUnique });

    if (!hasUnique) {
      let arr = folderSigMap.get(sig);
      if (!arr) {
        arr = [];
        folderSigMap.set(sig, arr);
      }
      arr.push({
        path: dir.path,
        norm: dir.norm,
        name: path.basename(dir.path) || dir.path,
        size: totalSize,
        fileCount,
        sides: Array.from(dir.sides)
      });
    }
  }

  // Filter valid duplicate folder groups (exclude root-vs-same-root or parent-inside-child)
  const rawDupFolders = [];
  for (const [sig, items] of folderSigMap) {
    if (items.length < 2) continue;
    // If comparing two different roots, require items to span across A and B (unless one is inside the other or user compares same root)
    if (!sameRoot) {
      const hasA = items.some((i) => i.sides.includes('A'));
      const hasB = items.some((i) => i.sides.includes('B'));
      if (!hasA || !hasB) continue;
    }
    rawDupFolders.push({
      sig,
      name: items[0].name,
      size: items[0].size,
      fileCount: items[0].fileCount,
      items
    });
  }

  // Collapse nested duplicate folders: if a folder is strictly inside another reported duplicate folder, hide the inner folder!
  rawDupFolders.sort((a, b) => b.size - a.size);
  const coveredFolderNorms = new Set();
  const duplicateFolders = [];

  for (const grp of rawDupFolders) {
    const allInsideCovered = grp.items.every((item) => {
      for (const cov of coveredFolderNorms) {
        if (item.norm !== cov && isInsideDir(item.norm, cov)) return true;
      }
      return false;
    });
    if (allInsideCovered) continue;

    duplicateFolders.push({
      id: grp.sig.slice(0, 12),
      name: grp.name,
      size: grp.size,
      fileCount: grp.fileCount,
      wastedBytes: grp.size * (grp.items.length - 1),
      items: grp.items.map((i) => ({ path: i.path, side: i.sides.join('+'), size: i.size }))
    });
    for (const item of grp.items) {
      coveredFolderNorms.add(item.norm);
    }
  }

  // Stage 5: Smart Duplicate Files — SUPPRESS files already inside any reported duplicate folder!
  const duplicateFiles = [];
  for (const [hash, group] of byFullHash) {
    if (group.length < 2) continue;

    // Exclude files that live inside an already-reported duplicate folder
    const outsideFiles = group.filter((f) => {
      for (const cov of coveredFolderNorms) {
        if (isInsideDir(f.norm, cov)) return false;
      }
      return true;
    });

    if (outsideFiles.length < 2) continue;

    if (!sameRoot) {
      const hasA = outsideFiles.some((f) => f.sides.has('A'));
      const hasB = outsideFiles.some((f) => f.sides.has('B'));
      if (!hasA || !hasB) continue;
    }

    duplicateFiles.push({
      id: hash.slice(0, 12),
      name: outsideFiles[0].name,
      size: outsideFiles[0].size,
      wastedBytes: outsideFiles[0].size * (outsideFiles.length - 1),
      items: outsideFiles.map((f) => ({
        path: f.path,
        side: Array.from(f.sides).join('+'),
        size: f.size
      }))
    });
  }

  duplicateFiles.sort((a, b) => b.wastedBytes - a.wastedBytes);

  const totalWastedBytes =
    duplicateFolders.reduce((acc, g) => acc + g.wastedBytes, 0) +
    duplicateFiles.reduce((acc, g) => acc + g.wastedBytes, 0);

  return {
    cancelled: false,
    pathA: path.resolve(pathA),
    pathB: path.resolve(effectiveB),
    totalFilesScanned: allFiles.length,
    duplicateFolderGroups: duplicateFolders.length,
    duplicateFileGroups: duplicateFiles.length,
    totalWastedBytes,
    duplicateFolders: duplicateFolders.slice(0, 150),
    duplicateFiles: duplicateFiles.slice(0, 300)
  };
}

function getAvailableDrives() {
  const drives = [];
  for (let code = 67; code <= 90; code++) {
    const letter = String.fromCharCode(code) + ':\\';
    try {
      if (fs.existsSync(letter)) drives.push(letter);
    } catch (_) {}
  }
  return drives;
}

module.exports = {
  scanDuplicates,
  getAvailableDrives
};
