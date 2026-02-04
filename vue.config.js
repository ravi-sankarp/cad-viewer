module.exports = {
  chainWebpack: config => {
    config.module
      .rule('wasm')
      .test(/\.wasm$/)
      .type('javascript/auto')
      .use('file-loader')
      .loader('file-loader')
      .options({ name: 'wasm/[name].[contenthash:8].[ext]' })

    config.module
      .rule('worker')
      .test(/\.worker\.js$/)
      .use('file-loader')
      .loader('file-loader')
      .options({ name: 'worker/[name].[contenthash:8].[ext]' })
  }
}
