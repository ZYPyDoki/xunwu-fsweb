<!--
  src/views/auth/Login.vue
  职责：登录页 —— 纯飞书免登中转页，无任何密码输入。
        飞书客户端内：挂载即静默免登，居中加载态；成功后按角色/redirect 落地。
        外部浏览器：唯一主按钮「使用飞书账号登录」走 OAuth 授权页（回退链路）。
        错误态：展示 feishu_error 或免登失败文案 + 重试 / 改用授权登录。
  依赖：utils/feishu-auth（trySilentLogin / startFeishuLogin / loadFeishuAuthConfig）
  注册：在 src/router/index.ts 注册路由 { path: '/login', name: 'login' }。
-->
<template>
  <div class="login-page">
    <a-card class="login-card" :bordered="false">
      <div class="login-header">
        <div class="login-logo">🔍</div>
        <h1 class="login-title">校园失物招领系统</h1>
        <p class="login-subtitle">让每一件失物回家</p>
      </div>

      <!-- 服务端未启用飞书：给出明确提示（无密码回退） -->
      <a-alert
        v-if="loaded && !config.enabled"
        class="login-error"
        type="error"
        :show-icon="true"
        message="飞书登录未启用，请联系管理员"
      />

      <!-- 飞书客户端内：静默免登加载态 -->
      <div v-else-if="inFeishu && state === 'loading'" class="silent-box">
        <a-spin :size="28" />
        <p class="silent-text">正在通过飞书身份进入…</p>
      </div>

      <!-- 错误态 -->
      <template v-else-if="state === 'error'">
        <a-alert
          class="login-error"
          type="error"
          :show-icon="true"
          :message="errorMsg"
        />
        <a-button
          class="primary-btn"
          type="primary"
          long
          :loading="retrying"
          @click="retrySilent"
        >
          重试
        </a-button>
        <a-button class="link-btn" type="text" long @click="oauthLogin">
          改用授权登录
        </a-button>
      </template>

      <!-- 外部浏览器：唯一主入口 -->
      <template v-else>
        <a-button
          class="primary-btn feishu-btn"
          type="primary"
          long
          :loading="oauthLoading"
          @click="oauthLogin"
        >
          <span class="feishu-mark">飞</span>
          使用飞书账号登录
        </a-button>
        <p class="feishu-hint">在飞书客户端内打开可免登录</p>
      </template>
    </a-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import {
  canAutoOauthFallback,
  getLastSilentError,
  isFeishuContainer,
  loadFeishuAuthConfig,
  markAutoOauthFallback,
  startFeishuLogin,
  trySilentLogin,
  type FeishuAuthConfig
} from '@/utils/feishu-auth'

const REDIRECT_KEY = 'lf_redirect'

const router = useRouter()
const route = useRoute()
const userStore = useUserStore()

const config = reactive<FeishuAuthConfig>({
  enabled: false,
  appId: '',
  mock: false
})
const loaded = ref(false)
const inFeishu = isFeishuContainer()
const state = ref<'loading' | 'error' | 'idle'>('idle')
const errorMsg = ref('')
const retrying = ref(false)
const oauthLoading = ref(false)

onMounted(async () => {
  const failed =
    typeof route.query.feishu_error === 'string' ? route.query.feishu_error : ''

  Object.assign(config, await loadFeishuAuthConfig())
  loaded.value = true

  if (failed) {
    state.value = 'error'
    errorMsg.value = failed
    return
  }

  if (inFeishu && config.enabled) {
    state.value = 'loading'
    await silentLogin()
  }
})

/** 静默免登：成功即按角色/redirect 落地；失败自动改用授权登录一次 */
async function silentLogin(force = false): Promise<void> {
  const ok = await trySilentLogin(force)
  if (ok) {
    finishLogin()
    return
  }
  // 端内免登失败（常见原因：当前页面地址未配置在应用「安全设置 > 重定向 URL」，
  // requestAuthCode 在 /login 页取码失败）：自动改用授权登录，避免"重试没用"死胡同
  if (inFeishu && config.enabled && canAutoOauthFallback()) {
    markAutoOauthFallback()
    startFeishuLogin(resolveTarget())
    return
  }
  state.value = 'error'
  // 优先展示服务端映射后的文案（如账号封禁 / 应用停用 / 租户不允许）
  errorMsg.value =
    getLastSilentError() || '飞书免登失败，请重试或改用授权登录'
}

/** 登录成功落地：管理员 → 后台，其余 → redirect 或首页 */
function finishLogin(): void {
  if (userStore.isAdmin) {
    try {
      sessionStorage.removeItem(REDIRECT_KEY)
    } catch {
      // 忽略存储异常
    }
    void router.replace('/admin')
    return
  }
  void router.replace(resolveTarget())
}

function resolveTarget(): string {
  let redirect = ''
  try {
    redirect = sessionStorage.getItem(REDIRECT_KEY) || ''
    sessionStorage.removeItem(REDIRECT_KEY)
  } catch {
    redirect = ''
  }
  if (!redirect && typeof route.query.redirect === 'string') {
    redirect = route.query.redirect
  }
  if (!redirect.startsWith('/') || redirect.startsWith('//')) return '/home'
  return redirect === '/login' ? '/home' : redirect
}

async function retrySilent(): Promise<void> {
  if (!config.enabled) return
  retrying.value = true
  state.value = 'loading'
  try {
    await silentLogin(true)
  } finally {
    retrying.value = false
  }
}

/** OAuth 授权页（外部浏览器唯一入口；客户端内免登失败时也可用） */
function oauthLogin(): void {
  oauthLoading.value = true
  startFeishuLogin(resolveTarget())
}
</script>

<style lang="less" scoped>
.login-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  background: transparent;
}

.login-card {
  width: 100%;
  max-width: 420px;
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.login-header {
  text-align: center;
  margin-bottom: 24px;
}

.login-logo {
  font-size: 40px;
  line-height: 1;
}

.login-title {
  margin: 12px 0 4px;
  font-size: 24px;
  line-height: 32px;
  font-weight: 600;
  color: @text-primary;
}

.login-subtitle {
  margin: 0;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}

.login-error {
  margin-bottom: 16px;
}

/* ---------------- 免登加载态 ---------------- */
.silent-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 24px 0;
}

.silent-text {
  margin: 0;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}

/* ---------------- 飞书登录 ---------------- */
.primary-btn {
  height: 48px;
  font-size: 16px;
  border-radius: @control-radius;
}

.feishu-btn {
  :deep(.arco-btn-content) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
}

.feishu-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-right: 8px;
  border-radius: 4px;
  background: #fff;
  color: @primary-color;
  font-size: 12px;
  line-height: 1;
  font-weight: 600;
}

.feishu-hint {
  margin: 10px 0 0;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
  text-align: center;
}

.link-btn {
  margin-top: 8px;
  height: 40px;
  font-size: 14px;
  color: @text-secondary;
}

/* XS：卡片占满安全边距内宽度，主按钮 48 */
@media (max-width: 599px) {
  .login-page {
    padding: 16px;
  }

  .login-card {
    max-width: none;
  }
}
</style>
