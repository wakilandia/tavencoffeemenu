import React, { useEffect, useRef, useState } from 'react';
import { supabase } from './supabaseClient';

const BUCKET = 'pixvault-images';
const DEFAULT_ALBUM_TITLE = 'Taven Coffee Menu';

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
  const [isZoomed, setIsZoomed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const fileInputRef = useRef(null);
  const stageRef = useRef(null);
  const touchStartX = useRef(null);
  const lastTapTime = useRef(0);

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
      setIsZoomed(false);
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
      setIsZoomed(false);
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
      setIsZoomed(false);
      showToast('Removed image');
    } catch (err) {
      setError(`Delete failed: ${err.message || err}`);
    }
  }

  function goTo(idx) {
    if (!images.length) return;
    const wrapped = (idx + images.length) % images.length;
    setActiveIndex(wrapped);
    setIsZoomed(false);
  }

  function handleTouchStart(e) {
    if (e.touches.length === 1) {
      touchStartX.current = e.touches[0].clientX;
    }
  }

  function handleTouchEnd(e) {
    if (touchStartX.current === null || isZoomed) return;
    const deltaX = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(deltaX) > 45) {
      if (deltaX < 0) goTo(activeIndex + 1);
      else goTo(activeIndex - 1);
    }
  }

  function handleStageTap() {
    const now = Date.now();
    if (now - lastTapTime.current < 280) {
      setIsZoomed((z) => !z);
    }
    lastTap
