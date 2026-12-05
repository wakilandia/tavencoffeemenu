import React, { useEffect, useRef, useState } from 'react';
import { supabase } from './supabaseClient';

const BUCKET = 'pixvault-images';
const DEFAULT_ALBUM_TITLE = 'Taven Coffee Menu';
const MIN_SCALE = 1;
const MAX_SCALE = 4;

function getTouchDistance(touches) {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

function clampPan(x, y, scale, stageEl) {
  if (scale <= 1 || !stageEl) return { x: 0, y: 0 };
  const rect = stageEl.getBoundingClientRect();
  const maxOffsetX = ((scale - 1) * rect.width) / 2 + 40;
  const maxOffsetY = ((scale - 1) * rect.height) / 2 + 40;
  return {
    x: Math.max(-maxOffsetX, Math.min(maxOffsetX, x)),
    y: Math.max(-maxOffsetY, Math.min(maxOffsetY, y)),
  };
}

export default function App() {
  const [album, setAlbum] = useState(null);
  const [images, setImages] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isShareView, setIsShareView] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const fileInputRef = useRef(null);
  const stageRef = useRef(null);
  const lastTapTime = useRef(0);
  const gestureRef = useRef({
    mode: null, // 'swipe' | 'pan' | 'pinch'
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    initialDist: 0,
    initialScale: 1,
  });

  const isZoomed = scale > 1.01;

  function resetZoom() {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }

  function setZoomLevel(nextScale) {
    const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Number(nextScale.toFixed(2))));
    if (clamped <= 1) {
      resetZoom();
      return;
    }
    setScale(clamped);
    setPan((prev) => clampPan(prev.x, prev.y, clamped, stageRef.current));
  }

  useEffect(() => {
    document.title = DEFAULT_ALBUM_TITLE;
    const params = new URLSearchParams(window.location.search);
    const shareFlag = params.get('view') === 'share';
    setIsShareView(shareFlag);
    setIsEditMode(!shareFlag);
    loadAlbumAndImages(params.get('album'));
  }, []);

  useEffect(() => {
    function onFullscreenChange() {
      const active = Boolean(
        document.fullscreenElement || document.webkitFullscreenElement
      );
      setIsFullscreen(active);
      resetZoom();
    }

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
    };
  }, []);

  async function loadAlbumAndImages(requestedId) {
    setLoading(true);
    setError('');
    try {
      let currentAlbum = null;

      if (requestedId) {
        const { data: byId } = await supabase
          .from('albums')
          .select('*')
          .eq('id', requestedId)
          .maybeSingle();
        currentAlbum = byId;
      }

      if (!currentAlbum) {
        const { data: firstAlbum, error: listErr } = await supabase
          .from('albums')
          .select('*')
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle();
        if (listErr) throw listErr;
        currentAlbum = firstAlbum;
      }

      if (!currentAlbum) {
        const { data: created, error: createErr } = await supabase
          .from('albums')
          .insert([{ title: DEFAULT_ALBUM_TITLE }])
          .select()
          .single();
        if (createErr) throw createErr;
        currentAlbum = created;
      }

      setAlbum(currentAlbum);

      const { data: rows, error: imgErr } = await supabase
        .from('album_images')
        .select('*')
        .eq('album_id', currentAlbum.id)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true });

      if (imgErr) throw imgErr;
      setImages(rows || []);
      setActiveIndex(0);
      resetZoom();
    } catch (err) {
      setError(`Failed to load menu: ${err.message || err}`);
    } finally {
      setLoading(false);
    }
  }

  function showToast(msg) {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? '' : prev));
    }, 2500);
  }

  async function handleFilesSelected(fileList) {
    if (!fileList || fileList.length === 0 || !album) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;

    setUploading(true);
    setError('');

    try {
      const baseOrder = images.length;
      const insertedRows = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
        const safeBase = file.name
          .replace(/\.[^/.]+$/, '')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 32);
        const path = `menu/${Date.now()}_${i}_${safeBase}.${ext}`;

        const { error: uploadErr } = await supabase.storage
          .from(BUCKET)
          .upload(path, file, { cacheControl: '3600', upsert: false });

        if (uploadErr) throw uploadErr;

        const { data: pubData } = supabase.storage.from(BUCKET).getPublicUrl(path);
        const publicUrl = pubData?.publicUrl;

        const { data: inserted, error: dbErr } = await supabase
          .from('album_images')
          .insert([
            {
              album_id: album.id,
              title: safeBase,
              caption: '',
              storage_path: path,
              image_url: publicUrl,
              public_url: publicUrl,
              sort_order: baseOrder + i,
            },
          ])
          .select()
          .single();

        if (dbErr) throw dbErr;
        insertedRows.push(inserted);
      }

      const nextList = [...images, ...insertedRows];
      setImages(nextList);
      setActiveIndex(nextList.length - insertedRows.length);
      resetZoom();
      showToast(`Uploaded ${insertedRows.length} image${insertedRows.length > 1 ? 's' : ''}`);
    } catch (err) {
      setError(`Upload failed: ${err.message || err}`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleDeleteCurrent() {
    const current = images[activeIndex];
    if (!current) return;
    setError('');
    try {
      if (current.storage_path) {
        await supabase.storage.from(BUCKET).remove([current.storage_path]);
      }
      const { error: delErr } = await supabase
        .from('album_images')
        .delete()
        .eq('id', current.id);
      if (delErr) throw delErr;

      const updated = images.filter((_, idx) => idx !== activeIndex);
      setImages(updated);
      setActiveIndex((prev) => Math.max(0, Math.min(prev, updated.length - 1)));
      resetZoom();
      showToast('Removed image');
    } catch (err) {
      setError(`Delete failed: ${err.message || err}`);
    }
  }

  function goTo(idx) {
    if (!images.length) return;
    const wrapped = (idx + images.length) % images.length;
    setActiveIndex(wrapped);
    resetZoom();
  }

  function handleTouchStart(e) {
    if (e.touches.length === 2) {
      gestureRef.current = {
        mode: 'pinch',
        startX: 0,
        startY: 0,
        startPanX: pan.x,
        startPanY: pan.y,
        initialDist: getTouchDistance(e.touches),
        initialScale: scale,
      };
      setIsDragging(false);
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      if (scale > 1.01) {
        gestureRef.current = {
          mode: 'pan',
          startX: t.clientX,
          startY: t.clientY,
          startPanX: pan.x,
          startPanY: pan.y,
          initialDist: 0,
          initialScale: scale,
        };
        setIsDragging(true);
      } else {
        gestureRef.current
