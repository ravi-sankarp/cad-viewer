<template>
  <div id="app">
    <CadApp />
  </div>
</template>

<script>
import CadApp from './components/CadApp.vue'

export default {
  name: 'App',
  components: {
    CadApp
  }
}
</script>

<style>
#app {
  min-height: 100vh;
}
</style>
