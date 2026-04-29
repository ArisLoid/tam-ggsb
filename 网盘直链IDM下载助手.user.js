// ==UserScript==
// @name         网盘直链IDM下载助手
// @namespace    https://github.com/
// @version      1.0.0
// @description  智能识别百度网盘、夸克网盘等下载界面的API直连，自动唤醒IDM扩展进行下载
// @author       Your Name
// @match        *://pan.baidu.com/*
// @match        *://pan.quark.cn/*
// @match        *://drive.quark.cn/*
// @match        *://www.aliyundrive.com/*
// @match        *://www.123pan.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_notification
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @run-at       document-end
// @connect      *
// ==/UserScript==

(function() {
    'use strict';

    const CONFIG = {
        debug: true,
        autoTrigger: true,
        idmDelay: 1000,
        maxRetries: 3,
        userAgents: {
            baidu: 'netdisk;P2SP;3.0.20.73',
            quark: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            default: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
    };

    const UTILS = {
        log: function(...args) {
            if (CONFIG.debug) {
                console.log('[网盘直链IDM助手]', ...args);
            }
        },
        error: function(...args) {
            console.error('[网盘直链IDM助手]', ...args);
            GM_notification({
                title: '网盘直链IDM助手',
                text: args.join(' '),
                timeout: 5000
            });
        },
        sleep: function(ms) {
            return new Promise(resolve => setTimeout(resolve, ms));
        },
        getCookies: function(domain) {
            const cookies = document.cookie.split(';').map(c => c.trim());
            return cookies.filter(c => !c.startsWith('__')).join('; ');
        },
        getQueryParam: function(name, url) {
            url = url || window.location.href;
            const regex = new RegExp('[?&]' + name + '=([^&#]*)');
            const results = regex.exec(url);
            return results === null ? null : decodeURIComponent(results[1].replace(/\+/g, ' '));
        },
        formatFileSize: function(bytes) {
            if (bytes === 0) return '0 Bytes';
            const k = 1024;
            const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
            const i = Math.floor(Math.log(bytes) / Math.log(k));
            return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
        }
    };

    const IDM_TRIGGER = {
        triggerWithIdmProtocol: function(url, referer, cookies, fileName) {
            UTILS.log('尝试使用idm://协议触发下载:', fileName);
            
            try {
                const idmUrl = new URL('idm://');
                idmUrl.searchParams.set('url', url);
                if (referer) idmUrl.searchParams.set('referer', referer);
                if (cookies) idmUrl.searchParams.set('cookies', cookies);
                if (fileName) idmUrl.searchParams.set('filename', fileName);
                
                const iframe = document.createElement('iframe');
                iframe.style.display = 'none';
                iframe.src = idmUrl.toString();
                document.body.appendChild(iframe);
                
                setTimeout(() => {
                    if (iframe.parentNode) {
                        iframe.parentNode.removeChild(iframe);
                    }
                }, 1000);
                
                UTILS.log('idm://协议触发成功');
                return true;
            } catch (e) {
                UTILS.error('idm://协议触发失败:', e);
                return false;
            }
        },
        
        triggerWithClick: function(url, referer, cookies, fileName) {
            UTILS.log('尝试使用模拟点击触发下载:', fileName);
            
            const link = document.createElement('a');
            link.href = url;
            link.style.display = 'none';
            
            if (fileName) {
                link.download = fileName;
            }
            
            document.body.appendChild(link);
            
            setTimeout(() => {
                link.click();
                setTimeout(() => {
                    if (link.parentNode) {
                        link.parentNode.removeChild(link);
                    }
                }, 500);
            }, 100);
            
            UTILS.log('模拟点击触发完成');
            return true;
        },
        
        triggerWithWindowOpen: function(url, referer, cookies, fileName) {
            UTILS.log('尝试使用window.open触发下载:', fileName);
            
            try {
                const win = window.open(url, '_blank');
                if (win) {
                    setTimeout(() => {
                        win.close();
                    }, 500);
                }
                
                UTILS.log('window.open触发完成');
                return true;
            } catch (e) {
                UTILS.error('window.open触发失败:', e);
                return false;
            }
        },
        
        triggerWithXmlHttpRequest: function(url, referer, cookies, fileName) {
            UTILS.log('尝试使用XMLHttpRequest触发下载:', fileName);
            
            return new Promise((resolve) => {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: url,
                    headers: {
                        'Referer': referer || window.location.href,
                        'Cookie': cookies,
                        'User-Agent': CONFIG.userAgents.default
                    },
                    onload: function(response) {
                        UTILS.log('XMLHttpRequest请求完成, status:', response.status);
                        resolve(true);
                    },
                    onerror: function(error) {
                        UTILS.error('XMLHttpRequest请求失败:', error);
                        resolve(false);
                    }
                });
            });
        },
        
        triggerWithDownloadAttribute: function(url, referer, cookies, fileName) {
            UTILS.log('尝试使用download属性触发下载:', fileName);
            
            try {
                const blob = new Blob([''], { type: 'application/octet-stream' });
                const blobUrl = URL.createObjectURL(blob);
                
                const link = document.createElement('a');
                link.href = url;
                link.download = fileName || 'download';
                link.style.display = 'none';
                document.body.appendChild(link);
                
                link.click();
                
                setTimeout(() => {
                    if (link.parentNode) {
                        link.parentNode.removeChild(link);
                    }
                    URL.revokeObjectURL(blobUrl);
                }, 500);
                
                UTILS.log('download属性触发完成');
                return true;
            } catch (e) {
                UTILS.error('download属性触发失败:', e);
                return false;
            }
        },
        
        triggerDownload: async function(url, referer, cookies, fileName, userAgent) {
            UTILS.log('开始触发IDM下载:', {
                url: url.substring(0, 50) + '...',
                referer: referer,
                fileName: fileName,
                userAgent: userAgent
            });
            
            GM_notification({
                title: '网盘直链IDM助手',
                text: `正在准备下载: ${fileName || '未知文件'}`,
                timeout: 3000
            });
            
            await UTILS.sleep(CONFIG.idmDelay);
            
            const methods = [
                { name: 'idm://协议', method: () => this.triggerWithIdmProtocol(url, referer, cookies, fileName) },
                { name: 'download属性', method: () => this.triggerWithDownloadAttribute(url, referer, cookies, fileName) },
                { name: '模拟点击', method: () => this.triggerWithClick(url, referer, cookies, fileName) },
                { name: 'window.open', method: () => this.triggerWithWindowOpen(url, referer, cookies, fileName) }
            ];
            
            for (let i = 0; i < methods.length; i++) {
                const { name, method } = methods[i];
                try {
                    UTILS.log(`尝试使用 ${name} 方法触发下载...`);
                    const result = await method();
                    if (result) {
                        UTILS.log(`${name} 方法触发成功`);
                        GM_notification({
                            title: '网盘直链IDM助手',
                            text: `下载任务已触发: ${fileName || '未知文件'}\n请检查IDM是否弹出下载窗口`,
                            timeout: 5000
                        });
                        return true;
                    }
                } catch (e) {
                    UTILS.error(`${name} 方法触发失败:`, e);
                }
            }
            
            UTILS.error('所有触发方法都失败了');
            GM_notification({
                title: '网盘直链IDM助手',
                text: `下载触发失败: ${fileName || '未知文件'}\n请手动复制链接到IDM`,
                timeout: 5000
            });
            
            return false;
        }
    };

    const BAIDU_NETDISK = {
        name: '百度网盘',
        domain: 'pan.baidu.com',
        
        isSupported: function() {
            return window.location.hostname.includes('pan.baidu.com');
        },
        
        getFileInfo: function() {
            try {
                const pathname = window.location.pathname;
                const url = window.location.href;
                
                if (pathname.includes('/s/') || pathname.includes('/share/')) {
                    return this.getShareFileInfo();
                }
                
                if (pathname.includes('/disk/main')) {
                    return this.getMainFileInfo();
                }
                
                return null;
            } catch (e) {
                UTILS.error('获取百度网盘文件信息失败:', e);
                return null;
            }
        },
        
        getShareFileInfo: function() {
            try {
                const surl = UTILS.getQueryParam('surl') || window.location.pathname.split('/s/')[1]?.split('?')[0];
                const pwd = UTILS.getQueryParam('pwd') || '';
                
                if (!surl) return null;
                
                return {
                    type: 'share',
                    surl: surl,
                    pwd: pwd,
                    url: window.location.href
                };
            } catch (e) {
                UTILS.error('获取百度网盘分享文件信息失败:', e);
                return null;
            }
        },
        
        getMainFileInfo: function() {
            try {
                const selectedFiles = this.getSelectedFiles();
                if (selectedFiles && selectedFiles.length > 0) {
                    return {
                        type: 'main',
                        files: selectedFiles,
                        url: window.location.href
                    };
                }
                return null;
            } catch (e) {
                UTILS.error('获取百度网盘主界面文件信息失败:', e);
                return null;
            }
        },
        
        getSelectedFiles: function() {
            try {
                const files = [];
                
                const selectedElements = document.querySelectorAll('.wp-s-pan-table__row--checked, .list-item.selected, [class*="selected"]');
                
                selectedElements.forEach(el => {
                    const fileInfo = this.parseFileElement(el);
                    if (fileInfo) {
                        files.push(fileInfo);
                    }
                });
                
                if (unsafeWindow.require) {
                    try {
                        const fileSystem = unsafeWindow.require('system-core:context/context.js').instanceForSystem;
                        if (fileSystem && fileSystem.getSelected) {
                            const selected = fileSystem.getSelected();
                            if (selected && selected.length > 0) {
                                return selected.map(f => ({
                                    name: f.filename || f.server_filename || f.name,
                                    size: f.size || 0,
                                    fsid: f.fs_id || f.id,
                                    path: f.path,
                                    isDir: f.isdir === 1
                                }));
                            }
                        }
                    } catch (e) {
                        UTILS.log('无法通过window.require获取选中文件:', e);
                    }
                }
                
                return files.length > 0 ? files : null;
            } catch (e) {
                UTILS.error('获取百度网盘选中文件失败:', e);
                return null;
            }
        },
        
        parseFileElement: function(el) {
            try {
                const nameEl = el.querySelector('.file-name, [class*="name"], .wp-s-pan-table__cell-name');
                const sizeEl = el.querySelector('.file-size, [class*="size"], .wp-s-pan-table__cell-size');
                
                const name = nameEl ? nameEl.textContent.trim() : '';
                const size = sizeEl ? sizeEl.textContent.trim() : '';
                
                if (name) {
                    return {
                        name: name,
                        sizeText: size,
                        element: el
                    };
                }
                return null;
            } catch (e) {
                return null;
            }
        },
        
        async getDownloadLink(fileInfo) {
            UTILS.log('开始获取百度网盘下载链接:', fileInfo);
            
            try {
                if (fileInfo.type === 'share') {
                    return await this.getShareDownloadLink(fileInfo);
                } else if (fileInfo.type === 'main') {
                    return await this.getMainDownloadLink(fileInfo);
                }
                
                return null;
            } catch (e) {
                UTILS.error('获取百度网盘下载链接失败:', e);
                return null;
            }
        },
        
        async getShareDownloadLink(fileInfo) {
            UTILS.log('获取百度网盘分享链接:', fileInfo.surl);
            
            try {
                const shareInfo = await this.getShareInfo(fileInfo.surl, fileInfo.pwd);
                if (!shareInfo) {
                    return null;
                }
                
                const downloadLinks = [];
                
                if (shareInfo.file_list && shareInfo.file_list.length > 0) {
                    for (const file of shareInfo.file_list) {
                        if (!file.isdir) {
                            const link = await this.getFileDownloadLink(
                                file.fs_id, 
                                shareInfo.shareid, 
                                shareInfo.uk,
                                file.server_filename
                            );
                            
                            if (link) {
                                downloadLinks.push({
                                    name: file.server_filename,
                                    size: file.size,
                                    url: link,
                                    referer: window.location.href,
                                    cookies: UTILS.getCookies(),
                                    userAgent: CONFIG.userAgents.baidu
                                });
                            }
                        }
                    }
                }
                
                return downloadLinks;
            } catch (e) {
                UTILS.error('获取百度网盘分享下载链接失败:', e);
                return null;
            }
        },
        
        async getShareInfo(surl, pwd) {
            return new Promise((resolve) => {
                const url = `https://pan.baidu.com/share/wxlist?channel=weixin&version=2.2.2&clienttype=25&web=1&surl=${surl}&pwd=${pwd}&root=1`;
                
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: url,
                    headers: {
                        'Referer': window.location.href,
                        'User-Agent': CONFIG.userAgents.baidu
                    },
                    onload: function(response) {
                        try {
                            const data = JSON.parse(response.responseText);
                            if (data.errno === 0) {
                                resolve({
                                    shareid: data.shareid,
                                    uk: data.uk,
                                    file_list: data.list || data.file_list
                                });
                            } else {
                                UTILS.error('获取分享信息失败, errno:', data.errno);
                                resolve(null);
                            }
                        } catch (e) {
                            UTILS.error('解析分享信息失败:', e);
                            resolve(null);
                        }
                    },
                    onerror: function(error) {
                        UTILS.error('请求分享信息失败:', error);
                        resolve(null);
                    }
                });
            });
        },
        
        async getFileDownloadLink(fsId, shareId, uk, fileName) {
            return new Promise((resolve) => {
                const signUrl = `https://pan.baidu.com/api/sharedownload?sign=&timestamp=&channel=chunlei&web=1&app_id=250528&clienttype=12`;
                
                GM_xmlhttpRequest({
                    method: 'POST',
                    url: signUrl,
                    headers: {
                        'Referer': window.location.href,
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'User-Agent': CONFIG.userAgents.baidu
                    },
                    data: `encrypt=0&product=share&uk=${uk}&primaryid=${shareId}&fid_list=%5B${fsId}%5D`,
                    onload: function(response) {
                        try {
                            const data = JSON.parse(response.responseText);
                            if (data.errno === 0 && data.list && data.list.length > 0) {
                                resolve(data.list[0].dlink);
                            } else {
                                UTILS.error('获取下载链接失败, errno:', data.errno);
                                resolve(null);
                            }
                        } catch (e) {
                            UTILS.error('解析下载链接失败:', e);
                            resolve(null);
                        }
                    },
                    onerror: function(error) {
                        UTILS.error('请求下载链接失败:', error);
                        resolve(null);
                    }
                });
            });
        },
        
        async getMainDownloadLink(fileInfo) {
            UTILS.log('获取百度网盘主界面下载链接:', fileInfo.files);
            
            const downloadLinks = [];
            
            if (fileInfo.files && fileInfo.files.length > 0) {
                for (const file of fileInfo.files) {
                    if (!file.isDir) {
                        const link = await this.getMainFileDownloadLink(file);
                        
                        if (link) {
                            downloadLinks.push({
                                name: file.name,
                                size: file.size,
                                url: link,
                                referer: window.location.href,
                                cookies: UTILS.getCookies(),
                                userAgent: CONFIG.userAgents.baidu
                            });
                        }
                    }
                }
            }
            
            return downloadLinks;
        },
        
        async getMainFileDownloadLink(file) {
            return new Promise((resolve) => {
                const fsId = file.fsid || file.id;
                const target = encodeURIComponent(file.path);
                
                const url = `https://pan.baidu.com/api/filemetas?target=${target}&dlink=1&channel=chunlei&web=1&app_id=250528&clienttype=0`;
                
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: url,
                    headers: {
                        'Referer': window.location.href,
                        'User-Agent': CONFIG.userAgents.baidu
                    },
                    onload: function(response) {
                        try {
                            const data = JSON.parse(response.responseText);
                            if (data.errno === 0 && data.info && data.info.length > 0) {
                                resolve(data.info[0].dlink);
                            } else {
                                UTILS.error('获取主界面文件下载链接失败, errno:', data.errno);
                                resolve(null);
                            }
                        } catch (e) {
                            UTILS.error('解析主界面文件下载链接失败:', e);
                            resolve(null);
                        }
                    },
                    onerror: function(error) {
                        UTILS.error('请求主界面文件下载链接失败:', error);
                        resolve(null);
                    }
                });
            });
        },
        
        addUI: function() {
            const self = this;
            
            const observer = new MutationObserver(function(mutations) {
                self.updateUI();
            });
            
            observer.observe(document.body, {
                childList: true,
                subtree: true
            });
            
            this.updateUI();
        },
        
        updateUI: function() {
            if (document.getElementById('idm-helper-baidu')) return;
            
            const downloadBtn = document.querySelector('.g-button-download, .wp-s-pan-btn--download, [class*="download"]');
            
            if (downloadBtn) {
                const parent = downloadBtn.parentNode;
                
                const idmBtn = document.createElement('button');
                idmBtn.id = 'idm-helper-baidu';
                idmBtn.className = downloadBtn.className + ' idm-helper-btn';
                idmBtn.innerHTML = 'IDM下载';
                idmBtn.style.marginLeft = '8px';
                idmBtn.style.backgroundColor = '#4CAF50';
                idmBtn.style.border = 'none';
                idmBtn.style.color = 'white';
                idmBtn.style.padding = '8px 16px';
                idmBtn.style.textAlign = 'center';
                idmBtn.style.textDecoration = 'none';
                idmBtn.style.display = 'inline-block';
                idmBtn.style.fontSize = '14px';
                idmBtn.style.cursor = 'pointer';
                idmBtn.style.borderRadius = '4px';
                
                idmBtn.onclick = async function() {
                    const fileInfo = BAIDU_NETDISK.getFileInfo();
                    if (fileInfo) {
                        const links = await BAIDU_NETDISK.getDownloadLink(fileInfo);
                        if (links && links.length > 0) {
                            for (const link of links) {
                                await IDM_TRIGGER.triggerDownload(
                                    link.url,
                                    link.referer,
                                    link.cookies,
                                    link.name,
                                    link.userAgent
                                );
                            }
                        } else {
                            UTILS.error('未能获取到下载链接');
                            GM_notification({
                                title: '网盘直链IDM助手',
                                text: '未能获取到下载链接，请检查是否已登录或文件是否可下载',
                                timeout: 5000
                            });
                        }
                    } else {
                        GM_notification({
                            title: '网盘直链IDM助手',
                            text: '请先选择要下载的文件',
                            timeout: 3000
                        });
                    }
                };
                
                parent.appendChild(idmBtn);
                UTILS.log('已添加IDM下载按钮到百度网盘界面');
            }
        }
    };

    const QUARK_NETDISK = {
        name: '夸克网盘',
        domain: 'pan.quark.cn',
        
        isSupported: function() {
            return window.location.hostname.includes('pan.quark.cn') || 
                   window.location.hostname.includes('drive.quark.cn');
        },
        
        getFileInfo: function() {
            try {
                const pathname = window.location.pathname;
                
                if (pathname.includes('/s/') || pathname.includes('/share/')) {
                    return this.getShareFileInfo();
                }
                
                if (pathname.includes('/disk') || pathname.includes('/drive')) {
                    return this.getMainFileInfo();
                }
                
                return null;
            } catch (e) {
                UTILS.error('获取夸克网盘文件信息失败:', e);
                return null;
            }
        },
        
        getShareFileInfo: function() {
            try {
                const shareId = window.location.pathname.split('/s/')[1]?.split('/')[0] || 
                                window.location.pathname.split('/share/')[1]?.split('/')[0];
                const pwd = UTILS.getQueryParam('pwd') || '';
                
                if (!shareId) return null;
                
                return {
                    type: 'share',
                    shareId: shareId,
                    pwd: pwd,
                    url: window.location.href
                };
            } catch (e) {
                UTILS.error('获取夸克网盘分享文件信息失败:', e);
                return null;
            }
        },
        
        getMainFileInfo: function() {
            try {
                const selectedFiles = this.getSelectedFiles();
                if (selectedFiles && selectedFiles.length > 0) {
                    return {
                        type: 'main',
                        files: selectedFiles,
                        url: window.location.href
                    };
                }
                return null;
            } catch (e) {
                UTILS.error('获取夸克网盘主界面文件信息失败:', e);
                return null;
            }
        },
        
        getSelectedFiles: function() {
            try {
                const files = [];
                
                const selectedElements = document.querySelectorAll('.file-item.selected, .list-item.active, [class*="selected"], [class*="active"]');
                
                selectedElements.forEach(el => {
                    const fileInfo = this.parseFileElement(el);
                    if (fileInfo) {
                        files.push(fileInfo);
                    }
                });
                
                return files.length > 0 ? files : null;
            } catch (e) {
                UTILS.error('获取夸克网盘选中文件失败:', e);
                return null;
            }
        },
        
        parseFileElement: function(el) {
            try {
                const nameEl = el.querySelector('.file-name, [class*="name"]');
                const sizeEl = el.querySelector('.file-size, [class*="size"]');
                
                const name = nameEl ? nameEl.textContent.trim() : '';
                const size = sizeEl ? sizeEl.textContent.trim() : '';
                
                if (name) {
                    return {
                        name: name,
                        sizeText: size,
                        element: el
                    };
                }
                return null;
            } catch (e) {
                return null;
            }
        },
        
        async getDownloadLink(fileInfo) {
            UTILS.log('开始获取夸克网盘下载链接:', fileInfo);
            
            try {
                if (fileInfo.type === 'share') {
                    return await this.getShareDownloadLink(fileInfo);
                } else if (fileInfo.type === 'main') {
                    return await this.getMainDownloadLink(fileInfo);
                }
                
                return null;
            } catch (e) {
                UTILS.error('获取夸克网盘下载链接失败:', e);
                return null;
            }
        },
        
        async getShareDownloadLink(fileInfo) {
            UTILS.log('获取夸克网盘分享链接:', fileInfo.shareId);
            
            try {
                const downloadLinks = await this.extractLinksFromPage();
                if (downloadLinks && downloadLinks.length > 0) {
                    return downloadLinks;
                }
                
                return await this.getShareDownloadLinkViaApi(fileInfo);
            } catch (e) {
                UTILS.error('获取夸克网盘分享下载链接失败:', e);
                return null;
            }
        },
        
        async extractLinksFromPage() {
            UTILS.log('尝试从页面提取下载链接...');
            
            try {
                const downloadLinks = [];
                
                const downloadButtons = document.querySelectorAll('a[href*="download"], button[class*="download"], [class*="download"]');
                
                for (const btn of downloadButtons) {
                    if (btn.href && btn.href.includes('http')) {
                        const fileName = this.getFileNameFromElement(btn);
                        
                        downloadLinks.push({
                            name: fileName || '夸克网盘下载',
                            size: 0,
                            url: btn.href,
                            referer: window.location.href,
                            cookies: UTILS.getCookies(),
                            userAgent: CONFIG.userAgents.quark
                        });
                    }
                }
                
                if (downloadLinks.length > 0) {
                    UTILS.log('从页面提取到', downloadLinks.length, '个下载链接');
                    return downloadLinks;
                }
                
                return null;
            } catch (e) {
                UTILS.error('从页面提取下载链接失败:', e);
                return null;
            }
        },
        
        getFileNameFromElement(el) {
            try {
                const parent = el.closest('.file-item, .list-item, .item');
                if (parent) {
                    const nameEl = parent.querySelector('.file-name, [class*="name"]');
                    if (nameEl) {
                        return nameEl.textContent.trim();
                    }
                }
                
                const text = el.textContent.trim();
                if (text && !text.includes('下载') && text.length < 100) {
                    return text;
                }
                
                return null;
            } catch (e) {
                return null;
            }
        },
        
        async getShareDownloadLinkViaApi(fileInfo) {
            return new Promise((resolve) => {
                const shareId = fileInfo.shareId;
                const pwd = fileInfo.pwd || '';
                
                const url = `https://drive-pc.quark.cn/1/clouddrive/share/pwd/verify?pr=ucpro&fr=pc`;
                
                GM_xmlhttpRequest({
                    method: 'POST',
                    url: url,
                    headers: {
                        'Content-Type': 'application/json',
                        'Referer': window.location.href,
                        'User-Agent': CONFIG.userAgents.quark
                    },
                    data: JSON.stringify({
                        share_id: shareId,
                        passcode: pwd
                    }),
                    onload: function(response) {
                        try {
                            const data = JSON.parse(response.responseText);
                            if (data.code === 0 && data.data) {
                                UTILS.log('夸克网盘分享验证成功');
                                resolve([{
                                    name: '夸克网盘文件',
                                    size: 0,
                                    url: null,
                                    referer: window.location.href,
                                    cookies: UTILS.getCookies(),
                                    userAgent: CONFIG.userAgents.quark,
                                    note: '夸克网盘需要手动点击下载按钮获取链接'
                                }]);
                            } else {
                                UTILS.error('夸克网盘分享验证失败:', data.message);
                                resolve(null);
                            }
                        } catch (e) {
                            UTILS.error('解析夸克网盘分享验证响应失败:', e);
                            resolve(null);
                        }
                    },
                    onerror: function(error) {
                        UTILS.error('请求夸克网盘分享验证失败:', error);
                        resolve(null);
                    }
                });
            });
        },
        
        async getMainDownloadLink(fileInfo) {
            UTILS.log('获取夸克网盘主界面下载链接:', fileInfo.files);
            
            return await this.extractLinksFromPage();
        },
        
        addUI: function() {
            const self = this;
            
            const observer = new MutationObserver(function(mutations) {
                self.updateUI();
            });
            
            observer.observe(document.body, {
                childList: true,
                subtree: true
            });
            
            this.updateUI();
            this.interceptNetworkRequests();
        },
        
        updateUI: function() {
            if (document.getElementById('idm-helper-quark')) return;
            
            const downloadBtn = document.querySelector('button[class*="download"], a[class*="download"], .btn-download');
            
            if (downloadBtn) {
                const parent = downloadBtn.parentNode;
                
                const idmBtn = document.createElement('button');
                idmBtn.id = 'idm-helper-quark';
                idmBtn.className = downloadBtn.className;
                idmBtn.innerHTML = 'IDM下载';
                idmBtn.style.marginLeft = '8px';
                idmBtn.style.backgroundColor = '#4CAF50';
                idmBtn.style.border = 'none';
                idmBtn.style.color = 'white';
                idmBtn.style.padding = '8px 16px';
                idmBtn.style.textAlign = 'center';
                idmBtn.style.textDecoration = 'none';
                idmBtn.style.display = 'inline-block';
                idmBtn.style.fontSize = '14px';
                idmBtn.style.cursor = 'pointer';
                idmBtn.style.borderRadius = '4px';
                
                idmBtn.onclick = async function() {
                    const fileInfo = QUARK_NETDISK.getFileInfo();
                    if (fileInfo) {
                        const links = await QUARK_NETDISK.getDownloadLink(fileInfo);
                        if (links && links.length > 0) {
                            for (const link of links) {
                                if (link.url) {
                                    await IDM_TRIGGER.triggerDownload(
                                        link.url,
                                        link.referer,
                                        link.cookies,
                                        link.name,
                                        link.userAgent
                                    );
                                } else {
                                    GM_notification({
                                        title: '网盘直链IDM助手',
                                        text: '夸克网盘需要先点击"下载"按钮，然后脚本会自动捕获下载链接并触发IDM',
                                        timeout: 5000
                                    });
                                }
                            }
                        } else {
                            UTILS.error('未能获取到下载链接');
                            GM_notification({
                                title: '网盘直链IDM助手',
                                text: '未能获取到下载链接，请先点击下载按钮',
                                timeout: 5000
                            });
                        }
                    } else {
                        GM_notification({
                            title: '网盘直链IDM助手',
                            text: '请先选择要下载的文件',
                            timeout: 3000
                        });
                    }
                };
                
                parent.appendChild(idmBtn);
                UTILS.log('已添加IDM下载按钮到夸克网盘界面');
            }
        },
        
        interceptNetworkRequests: function() {
            UTILS.log('开始拦截夸克网盘网络请求...');
            
            const originalXHROpen = unsafeWindow.XMLHttpRequest.prototype.open;
            const originalXHRSend = unsafeWindow.XMLHttpRequest.prototype.send;
            const originalFetch = unsafeWindow.fetch;
            
            unsafeWindow.XMLHttpRequest.prototype.open = function(method, url) {
                this._url = url;
                this._method = method;
                return originalXHROpen.apply(this, arguments);
            };
            
            unsafeWindow.XMLHttpRequest.prototype.send = function(data) {
                const self = this;
                const url = this._url;
                
                if (url && (url.includes('download') || url.includes('file') || url.includes('link'))) {
                    UTILS.log('拦截到XMLHttpRequest请求:', url.substring(0, 80));
                    
                    this.addEventListener('load', function() {
                        try {
                            const response = this.responseText;
                            if (response) {
                                const links = QUARK_NETDISK.extractLinksFromResponse(response);
                                if (links && links.length > 0) {
                                    QUARK_NETDISK.processInterceptedLinks(links);
                                }
                            }
                        } catch (e) {
                            UTILS.log('解析XMLHttpRequest响应失败:', e);
                        }
                    });
                }
                
                return originalXHRSend.apply(this, arguments);
            };
            
            unsafeWindow.fetch = async function(url, options) {
                const urlStr = typeof url === 'string' ? url : url.url;
                
                if (urlStr && (urlStr.includes('download') || urlStr.includes('file') || urlStr.includes('link'))) {
                    UTILS.log('拦截到fetch请求:', urlStr.substring(0, 80));
                }
                
                const response = await originalFetch.apply(this, arguments);
                
                if (urlStr && (urlStr.includes('download') || urlStr.includes('file') || urlStr.includes('link'))) {
                    try {
                        const clonedResponse = response.clone();
                        const text = await clonedResponse.text();
                        
                        const links = QUARK_NETDISK.extractLinksFromResponse(text);
                        if (links && links.length > 0) {
                            QUARK_NETDISK.processInterceptedLinks(links);
                        }
                    } catch (e) {
                        UTILS.log('解析fetch响应失败:', e);
                    }
                }
                
                return response;
            };
            
            UTILS.log('网络请求拦截已启用');
        },
        
        extractLinksFromResponse(responseText) {
            try {
                const links = [];
                
                const urlRegex = /(https?:\/\/[^"'\s<>]+)/g;
                let match;
                
                while ((match = urlRegex.exec(responseText)) !== null) {
                    const url = match[0];
                    
                    if (this.isDownloadUrl(url)) {
                        if (!links.some(l => l.url === url)) {
                            const fileName = this.extractFileNameFromUrl(url);
                            
                            links.push({
                                name: fileName || '夸克网盘下载',
                                size: 0,
                                url: url,
                                referer: window.location.href,
                                cookies: UTILS.getCookies(),
                                userAgent: CONFIG.userAgents.quark
                            });
                        }
                    }
                }
                
                try {
                    const json = JSON.parse(responseText);
                    this.extractLinksFromJson(json, links);
                } catch (e) {
                    
                }
                
                return links.length > 0 ? links : null;
            } catch (e) {
                UTILS.error('从响应中提取链接失败:', e);
                return null;
            }
        },
        
        isDownloadUrl(url) {
            if (!url || url.length < 10) return false;
            
            const downloadKeywords = [
                'download', 'file', 'link', 'get', 'api',
                '.mp4', '.mkv', '.avi', '.mov', '.wmv',
                '.zip', '.rar', '.7z', '.tar', '.gz',
                '.exe', '.apk', '.iso', '.dmg',
                '.pdf', '.doc', '.docx', '.xls', '.xlsx',
                '.jpg', '.jpeg', '.png', '.gif', '.bmp',
                '.mp3', '.flac', '.wav', '.aac',
                'pan.quark.cn', 'drive.quark.cn',
                'quark.cn', 'aliyuncs.com', 'qiniucdn.com'
            ];
            
            const lowerUrl = url.toLowerCase();
            for (const keyword of downloadKeywords) {
                if (lowerUrl.includes(keyword.toLowerCase())) {
                    return true;
                }
            }
            
            return false;
        },
        
        extractFileNameFromUrl(url) {
            try {
                const urlObj = new URL(url);
                const pathname = urlObj.pathname;
                const segments = pathname.split('/');
                
                for (let i = segments.length - 1; i >= 0; i--) {
                    const segment = segments[i];
                    if (segment && segment.includes('.')) {
                        const decoded = decodeURIComponent(segment);
                        if (decoded.length < 100 && !decoded.includes('/')) {
                            return decoded;
                        }
                    }
                }
                
                const fileName = urlObj.searchParams.get('filename') || 
                                urlObj.searchParams.get('fname') ||
                                urlObj.searchParams.get('name');
                
                if (fileName) {
                    return decodeURIComponent(fileName);
                }
                
                return null;
            } catch (e) {
                return null;
            }
        },
        
        extractLinksFromJson(obj, links) {
            if (!obj) return;
            
            if (typeof obj === 'string') {
                if (this.isDownloadUrl(obj) && !links.some(l => l.url === obj)) {
                    const fileName = this.extractFileNameFromUrl(obj);
                    links.push({
                        name: fileName || '夸克网盘下载',
                        size: 0,
                        url: obj,
                        referer: window.location.href,
                        cookies: UTILS.getCookies(),
                        userAgent: CONFIG.userAgents.quark
                    });
                }
                return;
            }
            
            if (Array.isArray(obj)) {
                for (const item of obj) {
                    this.extractLinksFromJson(item, links);
                }
                return;
            }
            
            if (typeof obj === 'object') {
                for (const key in obj) {
                    const value = obj[key];
                    
                    if (key.toLowerCase().includes('download') || 
                        key.toLowerCase().includes('url') || 
                        key.toLowerCase().includes('link') ||
                        key.toLowerCase().includes('dlink') ||
                        key.toLowerCase().includes('download_url')) {
                        if (typeof value === 'string' && this.isDownloadUrl(value) && !links.some(l => l.url === value)) {
                            let fileName = obj.file_name || obj.filename || obj.name || obj.server_filename;
                            if (!fileName) {
                                fileName = this.extractFileNameFromUrl(value);
                            }
                            
                            links.push({
                                name: fileName || '夸克网盘下载',
                                size: obj.size || 0,
                                url: value,
                                referer: window.location.href,
                                cookies: UTILS.getCookies(),
                                userAgent: CONFIG.userAgents.quark
                            });
                        }
                    }
                    
                    this.extractLinksFromJson(value, links);
                }
            }
        },
        
        async processInterceptedLinks(links) {
            if (!links || links.length === 0) return;
            
            UTILS.log('处理拦截到的下载链接:', links.length);
            
            for (const link of links) {
                if (link.url) {
                    GM_notification({
                        title: '网盘直链IDM助手',
                        text: `检测到下载链接: ${link.name}\n正在触发IDM下载...`,
                        timeout: 3000
                    });
                    
                    await IDM_TRIGGER.triggerDownload(
                        link.url,
                        link.referer,
                        link.cookies,
                        link.name,
                        link.userAgent
                    );
                }
            }
        }
    };

    const ALIYUN_DRIVE = {
        name: '阿里云盘',
        domain: 'www.aliyundrive.com',
        
        isSupported: function() {
            return window.location.hostname.includes('aliyundrive.com');
        },
        
        getFileInfo: function() {
            try {
                const pathname = window.location.pathname;
                
                if (pathname.includes('/s/')) {
                    return {
                        type: 'share',
                        shareId: pathname.split('/s/')[1]?.split('/')[0],
                        url: window.location.href
                    };
                }
                
                if (pathname.includes('/drive')) {
                    return {
                        type: 'main',
                        url: window.location.href
                    };
                }
                
                return null;
            } catch (e) {
                UTILS.error('获取阿里云盘文件信息失败:', e);
                return null;
            }
        },
        
        async getDownloadLink(fileInfo) {
            UTILS.log('开始获取阿里云盘下载链接:', fileInfo);
            
            try {
                const downloadLinks = await QUARK_NETDISK.extractLinksFromPage();
                if (downloadLinks && downloadLinks.length > 0) {
                    return downloadLinks;
                }
                
                return null;
            } catch (e) {
                UTILS.error('获取阿里云盘下载链接失败:', e);
                return null;
            }
        },
        
        addUI: function() {
            QUARK_NETDISK.addUI.call(this);
        }
    };

    const PAN123 = {
        name: '123网盘',
        domain: 'www.123pan.com',
        
        isSupported: function() {
            return window.location.hostname.includes('123pan.com');
        },
        
        getFileInfo: function() {
            try {
                const pathname = window.location.pathname;
                
                if (pathname.includes('/s/')) {
                    return {
                        type: 'share',
                        shareId: pathname.split('/s/')[1]?.split('/')[0],
                        url: window.location.href
                    };
                }
                
                return null;
            } catch (e) {
                UTILS.error('获取123网盘文件信息失败:', e);
                return null;
            }
        },
        
        async getDownloadLink(fileInfo) {
            UTILS.log('开始获取123网盘下载链接:', fileInfo);
            
            try {
                const downloadLinks = await QUARK_NETDISK.extractLinksFromPage();
                if (downloadLinks && downloadLinks.length > 0) {
                    return downloadLinks;
                }
                
                return null;
            } catch (e) {
                UTILS.error('获取123网盘下载链接失败:', e);
                return null;
            }
        },
        
        addUI: function() {
            QUARK_NETDISK.addUI.call(this);
        }
    };

    const PLATFORMS = [
        BAIDU_NETDISK,
        QUARK_NETDISK,
        ALIYUN_DRIVE,
        PAN123
    ];

    function init() {
        UTILS.log('网盘直链IDM助手初始化...');
        UTILS.log('当前URL:', window.location.href);
        
        let activePlatform = null;
        
        for (const platform of PLATFORMS) {
            if (platform.isSupported()) {
                activePlatform = platform;
                break;
            }
        }
        
        if (activePlatform) {
            UTILS.log('检测到支持的平台:', activePlatform.name);
            
            activePlatform.addUI();
            
            UTILS.log('平台初始化完成:', activePlatform.name);
            
            GM_registerMenuCommand('手动触发下载', function() {
                const fileInfo = activePlatform.getFileInfo();
                if (fileInfo) {
                    activePlatform.getDownloadLink(fileInfo).then(links => {
                        if (links && links.length > 0) {
                            links.forEach(async (link, index) => {
                                await UTILS.sleep(index * 500);
                                IDM_TRIGGER.triggerDownload(
                                    link.url,
                                    link.referer,
                                    link.cookies,
                                    link.name,
                                    link.userAgent
                                );
                            });
                        }
                    });
                }
            });
            
            GM_registerMenuCommand('设置自动触发', function() {
                const current = GM_getValue('autoTrigger', CONFIG.autoTrigger);
                const newValue = !current;
                GM_setValue('autoTrigger', newValue);
                CONFIG.autoTrigger = newValue;
                GM_notification({
                    title: '网盘直链IDM助手',
                    text: `自动触发已${newValue ? '启用' : '禁用'}`,
                    timeout: 3000
                });
            });
            
            GM_registerMenuCommand('调试信息', function() {
                const info = {
                    platform: activePlatform.name,
                    url: window.location.href,
                    autoTrigger: GM_getValue('autoTrigger', CONFIG.autoTrigger),
                    cookies: UTILS.getCookies()
                };
                console.log('调试信息:', info);
                GM_notification({
                    title: '网盘直链IDM助手',
                    text: `调试信息已输出到控制台`,
                    timeout: 3000
                });
            });
            
        } else {
            UTILS.log('当前页面不支持任何网盘平台');
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
