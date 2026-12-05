export const KIND_LABEL = {
  photo: '照片',
  video: '视频',
  audio: '音频',
  doc: '文档',
  other: '其他',
};

export const KIND_ORDER = ['photo', 'video', 'audio', 'doc', 'other'];

export const KIND_ICON = {
  photo: 'photo',
  video: 'video',
  audio: 'audio',
  doc: 'doc',
  other: 'other',
};

export const SOURCE_LABEL = {
  exif: 'EXIF',
  filename: '文件名',
  mtime: '文件时间',
  folder: '目录',
  import: '导入时间',
};

export const SORT_LABEL = {
  taken_desc: '拍摄时间 ↓',
  taken_asc: '拍摄时间 ↑',
  uploaded: '最近上传',
  name: '名称 A-Z',
  size: '文件大小 ↓',
};

export const state = {
  kind: 'all',
  favorite: false,
  recent: false,
  year: null,
  month: null,
  tag: null,
  q: '',
  sort: 'taken_desc',
  page: 1,
  pageSize: 120,
  total: 0,
  items: [],
  facets: null,
  env: null,
  libraries: [],
  activeLibraryId: null,
  inbox: null,
  index: null,
  ai: null,
  aiSettings: null,
  current: null,
  viewerIndex: -1,
  loading: false,
  seq: 0,
  uploading: false,
};

export function effectiveSort() {
  return state.recent ? 'uploaded' : state.sort;
}

export function hasFilters() {
  return (
    state.favorite ||
    state.recent ||
    state.kind !== 'all' ||
    !!state.year ||
    !!state.month ||
    !!state.tag ||
    !!state.q
  );
}

export function clearFilters() {
  state.kind = 'all';
  state.favorite = false;
  state.recent = false;
  state.year = null;
  state.month = null;
  state.tag = null;
  state.q = '';
}