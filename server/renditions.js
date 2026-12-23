// Generate one SDR playback copy, preserving aspect ratio without upscaling.
function plan(stream) {
  const {width, height, color_transfer: transfer, codec_tag_string: tag} = stream
  if (!(width > 0 && height > 0)) throw Error('无法识别视频尺寸')
  const dv = stream.side_data_list?.find(d => d.dv_profile != null)
  const compatibility = dv?.dv_bl_signal_compatibility_id
  if (dv?.dv_profile === 5 || (dv && dv.dv_profile !== 7 && ![1,2,4].includes(compatibility)) ||
      (!dv && ['dvhe','dvh1'].includes(tag))) {
    throw Error('杜比视界缺少可确认的兼容基础层，请使用 HDR10 或 SDR 片源')
  }
  const hdr = ['smpte2084','arib-std-b67'].includes(transfer) ||
    dv?.dv_profile === 7 || [1,4].includes(compatibility)
  const trc = transfer === 'arib-std-b67' || compatibility === 4 ? 'arib-std-b67' : 'smpte2084'
  const tone = hdr ? [
    'setparams=colorspace=bt2020nc:color_primaries=bt2020:color_trc='+trc,'zscale=t=linear:npl=100',
    'format=gbrpf32le','zscale=p=bt709','tonemap=tonemap=mobius:desat=2:peak=10',
    'zscale=t=bt709:m=bt709:r=tv','format=yuv420p'
  ] : []
  const scale = Math.min(1, 1920 / width, 1080 / height)
  const w = Math.max(2, 2 * Math.floor(width * scale / 2))
  const h = Math.max(2, 2 * Math.floor(height * scale / 2))
  const filter = [`scale=${w}:${h}`, ...tone].join(',')
  return [{name:'1080p', w, h, rate:4000, bandwidth:5000000, filter, hdr}]
}

function inputFlags(input) {
  return input.startsWith('/proc/') ? ['-protocol_whitelist','file','-format_whitelist','matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,avi,mpeg,mpegts,flv,asf,ogg,rm'] : []
}
module.exports={plan,inputFlags}
