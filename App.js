import React, {useEffect, useRef, useState} from 'react';
import {AppState, BackHandler, StatusBar, StyleSheet, Vibration, View} from 'react-native';
import {WebView} from 'react-native-webview';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {VLCPlayer} from 'react-native-vlc-media-player';
import * as Picker from 'expo-document-picker';
import * as Library from 'expo-media-library';
import * as Thumbs from 'expo-video-thumbnails';
import * as Brightness from 'expo-brightness';
import * as Orientation from 'expo-screen-orientation';
import {activateKeepAwakeAsync, deactivateKeepAwake} from 'expo-keep-awake';
import * as Sharing from 'expo-sharing';
import HTML from './html';

const SOURCE = {html: HTML, baseUrl: 'file:///android_asset/'};
const portrait = () => Orientation.lockAsync(Orientation.OrientationLock.PORTRAIT_UP);
const encode = u => encodeURI(u).replace(/#/g, '%23').replace(/\?/g, '%3F');
const defined = o => Object.fromEntries(Object.entries(o).filter(([, x]) => x != null));

async function scan() {
  const permission = await Library.requestPermissionsAsync(false, ['video']);
  if (!permission.granted) throw new Error('Allow video access in Settings');
  const files = [];
  let after, more = true;
  while (more) {
    const page = await Library.getAssetsAsync({mediaType: 'video', first: 200, after});
    files.push(...page.assets.map(a => ({id: a.id, name: a.filename, url: encode(a.uri), dur: a.duration,
      w: a.width, h: a.height, added: a.modificationTime, folder: a.uri.split('/').slice(-2)[0], size: 0})));
    after = page.endCursor;
    more = page.hasNextPage;
  }
  return files;
}

export default function App() {
  const web = useRef(null);
  const [full, setFull] = useState(false);
  const [v, setV] = useState({});
  const toWeb = m => web.current?.injectJavaScript(`window.onNative(${JSON.stringify(m)});true;`);
  const emit = (e, d = {}) => toWeb({type: 'V', e, time: d.currentTime, duration: d.duration, audio: d.audioTracks, text: d.textTracks});

  useEffect(() => {
    portrait();
    const back = BackHandler.addEventListener('hardwareBackPress', () => { toWeb({type: 'BACK'}); return true; });
    const state = AppState.addEventListener('change', s => s === 'background' && toWeb({type: 'PAUSE'}));
    return () => { back.remove(); state.remove(); };
  }, []);

  const onMessage = async e => {
    try {
      const m = JSON.parse(e.nativeEvent.data);
      if (m.type === 'VLC') setV({...m.s});
      if (m.type === 'SCAN') toWeb({type: 'SCANNED', files: await scan()});
      if (m.type === 'DELETE') {
        await Library.deleteAssetsAsync([m.id]);
        toWeb({type: 'SCANNED', files: await scan()});
      }
      if (m.type === 'THUMB') {
        let uri = null;
        try { uri = (await Thumbs.getThumbnailAsync(m.url, {time: 1000, quality: 0.5})).uri; } catch (err) {}
        toWeb({type: 'THUMB', url: m.url, uri});
      }
      if (m.type === 'PICK' || m.type === 'SUB') {
        const video = m.type === 'PICK';
        const r = await Picker.getDocumentAsync({type: video ? 'video/*' : '*/*', multiple: video, copyToCacheDirectory: true});
        if (r.canceled) return;
        if (video) toWeb({type: 'PICKED', files: r.assets.map(a => ({name: a.name, url: a.uri, size: a.size || 0}))});
        else toWeb({type: 'SUB', uri: r.assets[0].uri});
      }
      if (m.type === 'PLAYER') {
        setFull(m.open);
        if (m.open) await activateKeepAwakeAsync();
        else {
          await deactivateKeepAwake();
          await Brightness.restoreSystemBrightnessAsync().catch(() => {});
          await portrait();
        }
      }
      if (m.type === 'BRIGHT') await Brightness.setBrightnessAsync(Math.max(0.05, Math.min(1, m.value)));
      if (m.type === 'ORIENTATION') {
        if (m.landscape) await Orientation.lockAsync(Orientation.OrientationLock.LANDSCAPE);
        else await portrait();
      }
      if (m.type === 'SHARE') await Sharing.shareAsync(m.url);
      if (m.type === 'HAPTIC') Vibration.vibrate(15);
      if (m.type === 'EXIT') BackHandler.exitApp();
    } catch (err) {
      toWeb({type: 'ERROR', text: String(err.message || err)});
    }
  };

  return (
    <SafeAreaProvider>
      <StatusBar hidden={full} barStyle="dark-content" backgroundColor="#f5f6fb" />
      <SafeAreaView edges={full ? [] : ['top', 'bottom', 'left', 'right']} style={{flex: 1, backgroundColor: full ? '#000' : '#f5f6fb'}}>
        <View style={{flex: 1}}>
          {v.uri ? (
            <VLCPlayer
              key={v.id + (v.sub || '')}
              style={[StyleSheet.absoluteFill, v.mirror && {transform: [{scaleX: -1}]}]}
              source={{uri: v.uri}}
              paused={v.paused}
              rate={v.rate}
              volume={Math.round(v.volume * 100)}
              muted={v.muted}
              resizeMode={v.fit}
              {...defined({seek: v.seek, audioTrack: v.audio, textTrack: v.text, subtitleUri: v.sub})}
              onLoad={d => emit('load', d)}
              onProgress={d => emit('time', d)}
              onEnd={() => emit('end')}
              onEnded={() => emit('end')}
              onError={() => emit('error')}
            />
          ) : null}
          <WebView
            ref={web}
            source={SOURCE}
            originWhitelist={['*']}
            onMessage={onMessage}
            javaScriptEnabled
            domStorageEnabled
            allowFileAccess
            allowFileAccessFromFileURLs
            allowUniversalAccessFromFileURLs
            overScrollMode="never"
            setBuiltInZoomControls={false}
            style={{flex: 1, backgroundColor: 'transparent'}}
          />
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
